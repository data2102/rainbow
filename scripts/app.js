/* ================= LADDER ZONE · r6rank.co.kr =================
   데이터는 서버(Postgres)에 저장됩니다. 이 스크립트는 API만 호출합니다.
   ============================================================== */

let players = [];
let matches = [];
let requests = [];
let me = null;              // 로그인한 계정 { handle, role }
let accounts = [];          // 계정 권한 목록 (웹마스터 이상)
let acctLogs = [];          // 계정 로그
let defSlots = [];          // 기본 출석 시간대가 걸린 회원 (웹마스터 이상)
let defSlotDay = '';        // 그 목록을 받아온 날
let tMatches = [];          // 대회 경기 기록
let posts = [];             // 게시판 글
let files = [];             // 자료실 · 중요글 먼저, 그 다음 최신순 (서버가 맞춰 준다)
let fileKinds = ['설치', '패치', '스킨', '타겟', '이미지', '기타'];
let fileMaxUpload = 3 * 1024 * 1024;
let filesLocked = false;   // 서버가 자료 목록을 보내지 않은 상태인가   // 서버가 알려주는 값으로 덮인다
let filePicked = null;                 // 지금 붙여둔 파일 {name, size, mime, data|null}
let season = null;          // 진행 중인 시즌
let seasons = [];           // 시즌 목록(진행 중 + 마감)
let viewSeasonId = null;    // 화면에서 보고 있는 달. null 이면 진행 중인 달
const seasonCache = {};     // 지난 달 상세 (id -> {players, matches})
let playSlots = [];         // 고를 수 있는 시간대
let attendOpen = true;      // 지금 출석 체크를 받는지 (0시~18시)
let attendCloseHour = 18;   // 출석이 닫히는 시각 (한국 시각)
let attendResetHour = 7;    // 출석이 초기화되는 시각 (한국 시각)
let nightDayStr = null;     // 리폿이 보는 '이 밤'의 날짜
let nightAttended = [];     // 그 밤에 출석 체크를 한 아이디
let playSchedule = [];      // [{handle, slot}] 오늘의 접속 예상 시간
let playToday = null;       // 그 예정이 어느 날짜 것인지
let openCommentForm = null; // 댓글 입력창이 열린 글 id
let rooms = [];             // 런쳐 방 8개
let myRoom = null;          // 내가 들어가 있는 방 번호
let roomMsgs = [];          // 그 방의 대화
let savedAddress = null;    // 내가 지난번에 적어둔 Radmin 주소
let connMode = 'radmin';    // 서로를 찾는 방법: 'radmin'(기본) | 'auto'(공인 IP)
let publicIp = null;        // 사이트가 읽은 내 공인 IP
let publicIpUsable = false; // 그 주소로 밖에서 찾아올 수 있는가 (CGNAT 이면 false)
let leavingOnPurpose = false;  // 내가 눌러서 나가는 중인가 (강퇴와 구분하려고)
let vpn = { network: '', password: null };  // Radmin 네트워크 안내 (비밀번호는 로그인해야 온다)

/* 대회 참가 팀. api/tournament.js 의 TEAMS 와 id 가 일치해야 합니다. */
const TOURNAMENT_TEAMS = [
  { id: 'A', label: 'A팀', members: ['SNC_LeNa', 'SNC_NEo', 'SNC_BlueBerry', 'Ranbo_zzang'] },
  { id: 'B', label: 'B팀', members: ['oK_Hyunjung', 'SNC_Gjplayer', '2MaNstorY_zZangGa', 'GET_Bumsang24'] },
  { id: 'C', label: 'C팀', members: ['oK_mEntAl', 'LOTUS_MEGA', 'soso', 'KIMPO_BORY'] },
  { id: 'D', label: 'D팀', members: ['LOTUS_JINWON2', 'Rambo702', 'PAC_Plus', 'oK_SkyLacK'] },
  { id: 'E', label: 'E팀', members: ['NE_Valley', 'oK_Carlos', 'PSN_JOKER', 'LOTUS_TeaRs'] },
];

/**
 * 본선에 오른 팀.
 *
 * 예선에서 쓰던 글자(A·C·D·E)를 그대로 이어 쓴다 — 5위로 떨어진 B팀 자리는
 * 비워둔다. 예선 명단과 사람 수도 이름 적는 방식도 다르므로 따로 둔다.
 */
const TOURNAMENT_TEAMS_FINAL = [
  { label: 'A팀', members: ['SNC_LeNa', 'SNC_NEo', 'SNC_BlueBerry', 'Ranbo_zzang', 'RID_HoSiN'] },
  { label: 'C팀', members: ['oK_mEntAl', 'LOTUS_MEGA', 'soso', 'KIMPO_BORY', 'SNC_Gjplayer'],
    reserve: 'LOTUS_NaiLaRt' },
  { label: 'D팀', members: ['LOTUS_JINWON2', 'Rambo702', 'PAC_Plus', 'oK_SkyLacK', 'oK_LuCkY'] },
  { label: 'E팀', members: ['NE_Valley', 'oK_Carlos', 'PSN_JOKER', 'LOTUS_TeaRs', 'oK_Hyunjung'] },
];

const MERCENARIES = ['RID_HoSiN', 'oK_LuCkY', 'SiLJanG', 'LOTUS_NaiLaRt'];

/* ---------- 회차별 대회 ----------

   회차마다 방식이 다르다. 한 화면에 섞지 않고 회차를 골라 보게 했다 —
   순위 메뉴에서 지난 달을 고르는 것과 같다.

     1회차 — 5팀. 예선 풀리그 뒤 상위 4팀이 본선 2패 탈락. 끝난 대회라 보기만 한다.
     2회차 — 두 팀이 6경기를 치른 대회. 끝난 뒤에 적은 것이라 화면에 그대로
            박아두었다 (대진을 계산할 것이 없다).
     3회차 — 4팀. 자리가 정해진 2패 탈락 여섯 판. 모두 3판 2선승. */

/** 지금 진행 중인 회차. api/tournament.js 의 LATEST_EDITION 과 같아야 한다. */
const TOURNAMENT_LATEST = 3;

/**
 * 회차 목록. 고르는 칸에 이 차례대로 들어간다 (최근 회차가 위).
 * 선택지도 여기서 만들어 쓴다 — 화면에 따로 적어두면 둘이 어긋난다.
 */
const TOURNAMENT_EDITIONS = [
  { id: 3, label: '3회차', state: '진행 중' },
  { id: 2, label: '2회차', state: '종료' },
  { id: 1, label: '1회차', state: '종료' },
];

/** 지금 화면에서 보고 있는 회차 */
let tourEdition = TOURNAMENT_LATEST;

/**
 * 3회차 조편성.
 *
 * 아이디는 순위표에 적힌 철자를 그대로 쓴다 — 대회 명단에만 다른 철자가
 * 적혀 있으면 같은 사람인지 알아보기 어렵다.
 */
const KO_TEAMS = [
  { id: 'A', label: 'A팀', members: ['SNC_LeNa', 'PAC_Plus', 'PSN_JOKER', 'NE_Valley', 'LOTUS_MEGA'] },
  { id: 'B', label: 'B팀', members: ['oK_mEntAl', 'oK_SkyLacK', 'SNC_BlueBerry', 'SNC_ranbozzang', 'LOTUS_NaiLaRt'] },
  { id: 'C', label: 'C팀', members: ['Rambo702', 'SNC_Gjplayer', 'SNC_HoSiN', 'oK_CarloS', 'oK_LuCkY'] },
  { id: 'D', label: 'D팀', members: ['LOTUS_JINWON2', 'LOTUS_TeaRs', 'soso', 'oK_hyunjung', 'SNC_NEo'] },
];

/**
 * 여섯 판. 차례대로 치른다.
 *
 * `wait` 는 앞 경기가 안 끝나 팀이 정해지지 않았을 때 그 자리에 적을 말이다.
 * 빈칸으로 두면 "아직 안 정해진 것"과 "아무도 없는 것"이 구분되지 않는다.
 */
/**
 * 첫 대진. 여기만 고치면 대진표 전체가 따라 흐른다.
 * api/tournament.js 의 KO_SEEDS 와 같아야 한다.
 */
const KO_SEEDS = { q1: ['A', 'C'], q2: ['B', 'D'] };

const KO_STAGES = [
  { id: 'q1', label: '예선 1경기', wait: KO_SEEDS.q1.map(id => id + '팀'),
    note: '진 팀은 패자전으로' },
  { id: 'q2', label: '예선 2경기', wait: KO_SEEDS.q2.map(id => id + '팀'),
    note: '진 팀은 패자전으로' },
  { id: 'wf', label: '승자전', wait: ['1경기 승자', '2경기 승자'],
    note: '이긴 팀은 결승 직행 · 진 팀은 최종전으로' },
  { id: 'lf', label: '패자전', wait: ['1경기 패자', '2경기 패자'],
    note: '이긴 팀은 최종전으로 · 진 팀은 2패로 탈락 (4위)' },
  { id: 'ff', label: '최종전', wait: ['승자전 패자', '패자전 승자'],
    note: '이긴 팀은 결승으로 · 진 팀은 2패로 탈락 (3위)' },
  { id: 'gf', label: '결승전', wait: ['승자전 승자', '최종전 승자'],
    note: '무패로 올라온 팀과 살아남은 팀의 대결 · 떨어진 팀에서 한 명씩 더 뽑아 6:6 으로 치릅니다' },
];

/** 토너먼트 팀 이름표 */
function koLabel(id) {
  const t = KO_TEAMS.find(x => x.id === id);
  return t ? t.label : (id || '');
}

/** 그 회차의 경기만 추린다. edition 이 없는 옛 기록은 1회차다. */
function tOf(edition) {
  return tMatches.filter(m => Number(m.edition || 1) === edition);
}

/**
 * 진행 중인 회차의 대진. 앞선 판이 끝나면 다음 판에 누가 오는지도 따라서 정해진다.
 * api/tournament.js 의 bracketKo() 와 계산이 같아야 한다.
 */
/** 3판 2선승 — 먼저 두 판을 가져간 팀이 그 경기의 승자다 */
const KO_WIN_GAMES = 2;
const KO_MAX_GAMES = 3;

/** 한 경기(한 자리)의 판들을 모아 승패를 센다 */
function koSeries(stage) {
  const games = tOf(TOURNAMENT_LATEST)
    .filter(m => m.stage === stage)
    .slice().sort((a, b) => (a.game || 0) - (b.game || 0));
  const wins = {};
  for (const g of games) wins[g.winner] = (wins[g.winner] || 0) + 1;
  const winner = Object.keys(wins).find(t => wins[t] >= KO_WIN_GAMES) || null;
  return { games, wins, winner };
}

function koBracket() {
  const ser = {};
  for (const st of KO_STAGES) ser[st.id] = koSeries(st.id);
  const pair = { q1: [...KO_SEEDS.q1], q2: [...KO_SEEDS.q2] };
  const won = (st) => ser[st].winner;
  // 진 팀은 '그 자리의 두 팀 중 이기지 않은 쪽'이다
  const lost = (st) => {
    const w = won(st);
    if (!w) return null;
    return (pair[st] || []).find(t => t && t !== w) || null;
  };
  pair.wf = [won('q1'), won('q2')];
  pair.lf = [lost('q1'), lost('q2')];
  pair.ff = [lost('wf'), won('lf')];
  pair.gf = [won('wf'), won('ff')];

  // 최종 순위. 결승까지 끝나야 1·2위가 갈린다.
  const place = { 1: won('gf'), 2: lost('gf'), 3: lost('ff'), 4: lost('lf') };
  return { ser, pair, place, won, lost };
}

/** 지금 보고 있는 회차가 진행 중인 대회인가 (끝난 회차는 손대지 않는다) */
function tourLive() { return tourEdition === TOURNAMENT_LATEST; }
/** 지금 화면에서 결과를 **등록**할 수 있는가 (관리자 이상) */
function tourEditable() { return canStaff() && tourLive(); }
/**
 * 기록을 **지우거나 되돌릴** 수 있는가 — 리더·웹마스터만.
 *
 * 앞 판이 뒷 판의 대진을 정하는 구조라 한 판을 지우면 뒤가 전부 어긋난다.
 * 넣는 것은 다시 넣으면 되지만 지우는 것은 그렇지 않아 문을 좁혔다.
 * 서버(`api/tournament.js` 의 remove)도 같은 자리에서 막는다.
 */
function tourDeletable() { return isAdmin() && tourLive(); }
const ADVANCING = 4;        // 예선 통과 팀 수
const CLAN_TOP = 5;         // 클랜 순위에 보여줄 등수
const TOP_N = 5;            // 개인 순위 표에 보여줄 인원
/**
 * Best Ratio 에 오르려면 **이번 달** 치러야 하는 경기 수.
 *
 * 한 판만 뛰어도 오르던 때는 2승 1패(66.7%)가 2·3위에 나란히 섰다. 실력이 딱
 * 5할인 사람도 3판을 치면 **절반의 확률로** 66.7% 이상이 나오므로, 그 자리는
 * 잘한 사람의 자리가 아니라 동전던지기의 자리였다.
 *
 * 20으로 둔 까닭은 판수 분포에 **틈**이 있기 때문이다 — 적게 뛴 사람과 제대로
 * 뛴 사람 사이가 비어 있어(9월 4→13, 10월 7→17, 11월 4→10), 선 근처에서
 * 오락가락할 사람이 거의 없다. 이번 달 기준 29명 중 21명이 남는다.
 *
 * 달이 바뀌면 모두 0판에서 시작하므로 **처음 엿새쯤은 자격자가 없다.**
 * 그동안은 빈 표 대신 '아직 아무도 채우지 못했다'고 적는다.
 */
const RATIO_MIN_GAMES = 20;
const STANDING_HIGHLIGHT = 5; // STANDING 표에서 색을 달리 줄 상위 등수

function teamLabel(id) {
  const t = TOURNAMENT_TEAMS.find(t => t.id === id);
  return t ? t.label : id;
}

let authToken = null;

/* ---------- 로그인 표를 어디에 둘까 ----------

   회원들이 들를 때마다 아이디와 비밀번호를 다시 치는 것이 힘들다고 해서,
   로그인하면 받는 표(token)를 브라우저에 적어둔다. 다음에 들어오면 그 표로
   바로 들어가진다.

   "로그인 상태 유지"를 켜면 브라우저를 닫아도 남는 곳에, 끄면 그 탭에서만
   사는 곳에 둔다. 어느 쪽이든 새로고침으로 로그인이 풀리지는 않는다.

   비밀번호는 어디에도 적어두지 않는다. 표만 있으면 다시 칠 일이 없고,
   비밀번호를 적어두면 이 컴퓨터를 쓰는 다른 사람이 그대로 가져가 어디서든
   로그인할 수 있게 된다. 표는 이 사이트에서만 쓰이고 지우면 그만이다.
   비밀번호를 브라우저에 맡기고 싶으면 브라우저가 물어볼 때 저장하면 된다. */

const TOKEN_KEY = 'r6-token';
const ID_KEY = 'r6-id';
const KEEP_KEY = 'r6-keep';

/** 사생활 보호 모드나 저장이 막힌 브라우저에서도 조용히 넘어간다 */
function store(kind) {
  try { return kind === 'local' ? window.localStorage : window.sessionStorage; }
  catch { return null; }
}
function readKey(key) {
  try {
    return (store('local') && store('local').getItem(key))
        || (store('session') && store('session').getItem(key)) || null;
  } catch { return null; }
}
function writeKey(key, value, remember) {
  try {
    const target = remember ? store('local') : store('session');
    const other = remember ? store('session') : store('local');
    if (other) other.removeItem(key);
    if (target) target.setItem(key, value);
  } catch { /* 저장이 막혀 있어도 그냥 쓴다 */ }
}
function dropKey(key) {
  try {
    if (store('local')) store('local').removeItem(key);
    if (store('session')) store('session').removeItem(key);
  } catch { /* noop */ }
}

/** 아이디는 늘 기억한다. 다음에 로그인 창을 열면 채워져 있다. */
function savedId() { return readKey(ID_KEY) || ''; }
/** "로그인 상태 유지"를 지난번에 켰었는가. 처음 오는 사람은 켠 것으로 본다. */
function keepPref() { return readKey(KEEP_KEY) !== '0'; }

function saveLogin(token, handle, remember) {
  writeKey(TOKEN_KEY, token, remember);
  writeKey(ID_KEY, handle, true);
  writeKey(KEEP_KEY, remember ? '1' : '0', true);
}
function clearLogin() { dropKey(TOKEN_KEY); }

let sortKey = 'point';
let sortDir = -1;

/* ---------- API ---------- */

function authHeaders() {
  return authToken ? { Authorization: 'Bearer ' + authToken } : {};
}

async function apiGet(url) {
  const r = await fetch(url, { headers: authHeaders(), cache: 'no-store' });
  return handleRes(r);
}

async function apiPost(url, payload) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(payload),
  });
  return handleRes(r);
}

async function handleRes(r) {
  let data = null;
  try { data = await r.json(); } catch { /* noop */ }
  if (!r.ok) {
    if (r.status === 401) {
      // 표가 만료됐거나 지워졌다. 들고 있어봐야 계속 튕기므로 버린다.
      authToken = null; me = null; clearLogin(); renderAuthBar();
    }
    const err = new Error((data && data.error) || `서버 오류 (${r.status})`);
    err.status = r.status;
    err.data = data;          // 서버가 덧붙인 값(예: 방장 준비가 필요하다는 표시)
    throw err;
  }
  return data;
}

/* ---------- 데이터 로드 ---------- */

async function loadState() {
  const d = await apiGet('/api/state');
  careerCache = {};   // 경기가 하나 늘면 누적도 등수도 달라진다
  season = d.season || null;
  players = d.players || [];
  matches = d.matches || [];
  requests = d.requests || [];
}

async function loadTournament() {
  try {
    const d = await apiGet('/api/tournament');
    tMatches = d.matches || [];
  } catch { tMatches = []; }
}

async function loadSeasons() {
  try {
    const d = await apiGet('/api/season');
    season = d.current || season;
    seasons = d.seasons || [];
  } catch { seasons = []; }
}

/** 지난 달 상세는 고를 때 한 번만 받아 두고 재사용한다 */
async function loadSeasonDetail(id) {
  if (seasonCache[id]) return seasonCache[id];
  const d = await apiGet('/api/season?id=' + encodeURIComponent(id));
  seasonCache[id] = { players: d.players || [], matches: d.matches || [], season: d.season };
  return seasonCache[id];
}

/* ---------- 보고 있는 달 ---------- */

/** 진행 중인 달을 보고 있으면 true. 이때는 실시간 데이터를 그대로 쓴다. */
function isLiveView() {
  return !viewSeasonId || (season && viewSeasonId === season.id);
}
function viewPlayers() {
  if (isLiveView()) return players;
  const d = seasonCache[viewSeasonId];
  return d ? d.players : [];
}
function viewMatches() {
  if (isLiveView()) return matches;
  const d = seasonCache[viewSeasonId];
  return d ? d.matches : [];
}
function viewSeason() {
  if (isLiveView()) return season;
  return seasons.find(s => s.id === viewSeasonId) || null;
}

/** 오늘의 접속 예정을 받아온다 */
async function loadAttendance() {
  try {
    const d = await apiGet('/api/attendance');
    if (d.slots) playSlots = d.slots;
    playSchedule = d.schedule || [];
    playToday = d.day || null;
    if (d.resetHour != null) attendResetHour = d.resetHour;
    if (d.closeHour != null) attendCloseHour = d.closeHour;
    attendOpen = d.open !== false;
    if (typeof d.ruleV2 === 'boolean') serverRuleV2 = d.ruleV2;
    if (typeof d.attendRule === 'boolean') serverAttendRule = d.attendRule;
    nightDayStr = (d.night && d.night.day) || null;
    nightAttended = (d.night && d.night.handles) || [];
  } catch {
    playSchedule = []; playToday = null;
    nightDayStr = null; nightAttended = [];
  }
}

/** 런쳐 방 현황. 이 요청 자체가 "아직 있다"는 신호가 된다. */
/**
 * 사이트까지 오가는 데 걸린 시간(ms).
 *
 * 게임 안에서 서로에게 가는 핑이 아니라 각자 회선이 이 사이트까지 얼마나
 * 빨리 닿는지다. 브라우저는 다른 사람과 직접 주고받을 수 없어서 게임 핑을
 * 잴 방법이 없다. 그래도 회선이 뻗는 사람은 여기서도 느리게 나오므로,
 * 누가 힘들어하는지 눈치채는 데는 쓸 만하다.
 */
let myRtt = null;
const PING_EVERY_MS = 10000;
let pingedAt = 0;

/* ---------- 조용할 때는 서버를 부르지 않는다 ----------
   자동 갱신은 뒤에 켜둔 탭에서도 계속 돌아간다. 보는 사람이 없는데도
   DB 는 그 부름 때문에 잠들지 못하고, 그 시간이 그대로 요금이 된다.
   그래서 (1) 화면이 보이지 않으면 멈추고 (2) 한동안 아무 조작이 없으면
   멈춘다. 돌아오는 순간 곧바로 한 번 받아오므로 낡은 화면을 보는 일은 없다. */

const STANDING_POLL_MS = 120000;          // 순위 자동 갱신 주기
const IDLE_STOP_MS = 10 * 60 * 1000;      // 이만큼 조작이 없으면 자동 갱신을 멈춘다

let lastTouchAt = Date.now();

/** 지금 이 화면이 사람 눈앞에 있는가 */
function pageVisible() { return document.visibilityState !== 'hidden'; }

/** 켜두고 자리를 뜬 상태인가 */
function idleAway() { return Date.now() - lastTouchAt > IDLE_STOP_MS; }

function initAwakeEvents() {
  const touch = () => { lastTouchAt = Date.now(); };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(t =>
    window.addEventListener(t, touch, { passive: true, capture: true }));
  window.addEventListener('focus', touch);
  document.addEventListener('visibilitychange', () => {
    if (!pageVisible()) return;
    touch();                 // 돌아왔으면 기다리지 말고
    refreshVisibleTab();     // 곧바로 한 번 받아온다
  });
}

/** 지금 열려 있는 탭이 쓰는 것만 다시 받아온다 */
async function refreshVisibleTab() {
  const standing = document.getElementById('tab-standing');
  if (!standing || !standing.classList.contains('active')) return;   // 런쳐는 제 타이머가 곧 돈다
  try { await loadState(); renderStanding(); renderTop5(); } catch { /* noop */ }
}

/**
 * 이 화면이 회선을 재는 방식의 판 번호. 서버의 것과 같아야 값이 받아들여진다.
 * 새로고침하지 않은 사람은 옛 판으로 재고 있으므로, 서버가 그 값을 버리고
 * 그 사람 자리는 "아직 못 쟀음"으로 비워둔다.
 */
const PING_VERSION = 3;
const APP_VERSION = 206;
let toldToRefresh = false;

/**
 * 그 경기에서 진 사람이 받은 점수. 서버의 lossGain() 과 같아야 한다.
 * 10월까지는 +1, 11월부터는 0 이다. 기록을 보여줄 때는 **그 경기가 열린 때**로
 * 재야 한다 — 지금으로 재면 지난달 기록까지 0 으로 보인다.
 */
const LOSS_GAIN = 1;
function lossGainAt(ts) { return ruleV2(ts) ? 0 : LOSS_GAIN; }

/** 새 계정·되살린 계정이 받는 임시 비밀번호. api/_lib.js 의 TEMP_PASSWORD 와 같아야 한다. */
const TEMP_PW = '1234';

/** 한 팀의 최소 인원. 1:1 은 래더 경기로 치지 않는다. 서버도 같은 값으로 막는다. */
const MIN_SIDE = 2;

/**
 * 회선이 얼마나 빨리 닿는지를 잰다.
 *
 * 작은 파일 하나를 받아오는 시간이다. 이 파일은 서버 프로그램을 거치지 않고
 * 가장 가까운 배포 지점에서 곧바로 나오므로, 남는 시간이 곧 그 사람의 회선이다.
 *
 * 처음에는 데이터베이스를 다녀오는 방 목록 요청으로 쟀다. 그 시간의 대부분이
 * 서버 몫이라 모두가 같은 값이 나왔다. 다음에는 아무 일도 하지 않는 서버 함수를
 * 따로 두었는데, 10초에 한 번만 부르는 함수라 부를 때마다 잠에서 깨느라
 * 그 시간이 통째로 값에 들어갔다 — 회선이 아니라 함수가 깨는 시간을 잰 것이다.
 * 그래서 서버를 아예 거치지 않는 파일로 바꿨다.
 */
async function measurePing() {
  if (Date.now() - pingedAt < PING_EVERY_MS) return;
  pingedAt = Date.now();
  try {
    const t0 = performance.now();
    // 캐시에서 꺼내오면 0ms 가 나오므로 매번 다른 주소로 부른다
    await fetch(`/ping.txt?t=${Date.now()}`, { cache: 'no-store' });
    myRtt = Math.round(performance.now() - t0);
  } catch { /* 못 쟀으면 지난 값을 그대로 둔다 */ }
}

/**
 * 서버가 보낸 런쳐 화면을 그대로 받아 적는다.
 *
 * 목록을 읽었을 때든 방에 막 들어갔을 때든 오는 내용이 같아서, 들어가기
 * 응답에 실려온 것도 이 길로 흘려보낸다 — 들어가고 나서 다시 물어볼 일이 없다.
 */
function applyRooms(d) {
  const before = myRoom;
  rooms = d.rooms || [];
  myRoom = d.myRoom || null;
  roomMsgs = d.messages || [];
  savedAddress = d.savedAddress || null;
  connMode = d.connMode || 'radmin';
  publicIp = d.publicIp || null;
  publicIpUsable = !!d.publicIpUsable;
  vpn = { network: d.network || '', password: d.networkPw || null };
  waiting = d.waiting || [];
  lobbyMsgs = d.lobbyMessages || [];
  capacityMin = d.capacityMin || capacityMin;
  maxTitle = d.maxTitle || maxTitle;
  if (d.appVersion && d.appVersion !== APP_VERSION) noticeNewVersion();
  countUnread();
  renderRoomJump();

  // 내가 누르지 않았는데 방에서 빠졌다면 알려준다
  if (before && !myRoom && !leavingOnPurpose) {
    showToast('방에서 나가게 되었습니다 · 강퇴되었거나 연결이 오래 끊겼습니다.');
  }
}

/**
 * 사이트가 바뀌었는데 이 화면만 예전 것일 때.
 *
 * 켜둔 채로 며칠을 두는 사람이 많다. 그 화면은 예전 코드를 계속 돌리므로
 * 새로 고친 부분이 그 사람에게만 안 보인다. 한 번만 알려준다 — 2초마다
 * 다시 뜨면 그게 더 성가시다.
 */
function noticeNewVersion() {
  if (toldToRefresh) return;
  toldToRefresh = true;
  showToast('사이트가 새로 바뀌었습니다 · 새로고침(F5) 해주세요.');
}

async function loadRooms() {
  try {
    applyRooms(await apiGet(
      `/api/room?pv=${PING_VERSION}` + (myRtt == null ? '' : `&rtt=${myRtt}`)));
  } catch {
    rooms = []; myRoom = null; roomMsgs = []; waiting = []; lobbyMsgs = [];
  }
  measurePing();   // 다음 요청에 실어 보낼 값을 미리 재둔다
}

/**
 * 게시판 글과 자료실을 한 번에 받아온다.
 * 둘은 서버에서도 한 함수에 들어 있다 — Vercel 무료 요금제가 배포 한 번에
 * 허용하는 서버리스 함수가 12개뿐이라 자료실을 따로 둘 수 없었다.
 */
async function loadPosts() {
  try {
    const d = await apiGet('/api/post');
    posts = d.posts || [];
    files = d.files || [];
    photos = d.photos || [];
    if (Number(d.photoMaxTitle) > 0) photoMaxTitle = Number(d.photoMaxTitle);
    if (Number(d.photoMaxBody) > 0) photoMaxBody = Number(d.photoMaxBody);
    filesLocked = !!d.filesLocked;
    if (Array.isArray(d.kinds) && d.kinds.length) fileKinds = d.kinds;
    if (Number(d.maxUpload) > 0) fileMaxUpload = Number(d.maxUpload);
  } catch { posts = []; files = []; photos = []; }
}
const loadFiles = loadPosts;

/** 계정 권한 목록과 로그. 관리자 이상만 받아온다. */
async function loadAccounts() {
  if (!canStaff()) { accounts = []; acctLogs = []; return; }
  try {
    const d = await apiPost('/api/account', { action: 'list' });
    accounts = d.accounts || [];
    if (d.teamOptions) teamOptions = d.teamOptions;
  } catch { accounts = []; }
  try {
    const d = await apiPost('/api/account', { action: 'logs' });
    acctLogs = d.logs || [];
  } catch { acctLogs = []; }
  try {
    const d = await apiPost('/api/attendance', { action: 'defaults' });
    defSlots = d.defaults || [];
    defSlotDay = d.day || '';
  } catch { defSlots = []; }
}

/* ---------- 계산 ---------- */

function ratio(p) {
  const total = p.wins + p.losses;
  if (total === 0) return 0;
  return Math.round((p.wins / total) * 1000) / 10;
}
function findPlayer(handle) { return players.find(p => p.handle === handle); }
function medalClass(rank) { return rank === 1 ? 'rank1' : rank === 2 ? 'rank2' : rank === 3 ? 'rank3' : ''; }

/**
 * 순위표 1·2·3위에 다는 메달. 색은 CSS 가 맡고 여기서는 모양만 그린다.
 *
 * 등수 숫자 칸이 아니라 **아이디 뒤**에 단다 — 숫자 자리에 넣으면 1~3위만
 * 글자 크기가 달라져 4위 아래와 줄이 안 맞는다.
 *
 * 메달 안에는 숫자를 넣지 않는다. 등수는 바로 왼쪽 Rank 칸에 이미 적혀 있어
 * 같은 숫자를 두 번 적는 꼴이고, 19px 안의 글자는 작아서 읽히지도 않는다.
 * 대신 `aria-label`·`title` 에 '1위' 를 남겨 화면을 못 보는 사람과 마우스를
 * 올린 사람에게는 등수가 전해지게 한다 — 색만으로는 금과 동이 비슷해 보인다.
 */
function medalIcon(rank) {
  const n = Number(rank) || 0;
  if (n < 1 || n > 3) return '';
  const label = n + '위';
  return `<span class="rank-medal m${n}" role="img" aria-label="${label}" title="${label}">`
    + '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" focusable="false">'
    + '<path d="M8 1 L10.5 7 L13.5 7 L11 1 Z" fill="currentColor" opacity=".55"/>'
    + '<path d="M16 1 L13.5 7 L10.5 7 L13 1 Z" fill="currentColor" opacity=".35"/>'
    + '<circle cx="12" cy="15" r="7.6" fill="currentColor"/>'
    // 숫자를 뺐으니 원이 밋밋하다. 안쪽에 테두리를 한 줄 넣어 메달로 읽히게 한다.
    + '<circle cx="12" cy="15" r="5.1" fill="none" stroke="var(--surface)" stroke-width="1" opacity=".55"/>'
    + '</svg></span>';
}

/**
 * 메달을 받을 세 사람. **POINT 순위**로 정한다.
 *
 * 표의 `rank` 는 지금 정렬을 따르므로 Win 순으로 바꾸면 1위가 달라진다.
 * 메달이 줄 위치를 따라가면 '정렬을 바꿨더니 금메달이 옮겨갔다' 가 된다 —
 * 메달은 사람에게 붙는 것이지 줄에 붙는 것이 아니다.
 *
 * 0점은 메달을 주지 않는다. 매달 1일에는 모두 0점이라, 안 그러면 아직
 * 한 판도 안 치른 달에 아이디 순서대로 금·은·동이 걸린다.
 */
function medalRanks(list) {
  const map = new Map();
  [...list].sort((a, b) => b.point - a.point)
    .filter(p => p.point > 0)
    .slice(0, 3)
    .forEach((p, i) => map.set(p.handle, i + 1));
  return map;
}
function pad2(n) { return String(n).padStart(2, '0'); }
function formatDateTime(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

/* ---------- 선수 카드 ---------- */

/**
 * 표 안의 이름을 누를 수 있게 감싼다.
 *
 * 순위표에서 이름만 보고는 그 사람이 누구와 잘 맞는지, 몇 승을 했는지
 * 알 수가 없었다. 이름을 누르면 그 사람 한 장이 열린다.
 */
function whoName(handle) {
  return `<span class="who-id" data-pcard="${esc(handle)}" role="button" tabindex="0">${esc(handle)}</span>`;
}

/** 궁합을 따질 때 이만큼은 함께 뛰어야 한다. 한 판 이겨서 100% 가 되는 것을 막는다. */
const MATE_MIN_GAMES = 3;
const MATE_TOP = 3;

/**
 * 한 번 받아온 누적 성적은 들고 있는다.
 * 카드를 열 때마다 서버를 두드리면 이름 하나 눌러보는 일이 무거워진다.
 * 새 경기가 들어오면(loadState) 비운다.
 */
let careerCache = {};

/**
 * 궁합 BEST 3. 이번 달 경기만 본다 — 달이 바뀌면 다시 0 부터 쌓인다.
 *
 * 함께 세 판 이상 뛴 사람 가운데 승률이 높은 순이다. 그런 사람이 셋이
 * 안 되면 많이 함께 뛴 사람으로 채운다 — 자리를 비워두면 왜 비었는지
 * 알 수가 없다.
 */
function bestMates(mates) {
  const all = (mates || []).map(x => ({
    ...x,
    losses: x.games - x.wins,
    pct: Math.round((x.wins / x.games) * 1000) / 10,
  }));
  const enough = all.filter(x => x.games >= MATE_MIN_GAMES)
    .sort((a, b) => b.pct - a.pct || b.wins - a.wins || b.games - a.games
                    || a.handle.localeCompare(b.handle));
  const rest = all.filter(x => x.games < MATE_MIN_GAMES)
    .sort((a, b) => b.games - a.games || b.pct - a.pct || a.handle.localeCompare(b.handle));
  return [...enough, ...rest].slice(0, MATE_TOP);
}

function pcRatio(wins, losses) {
  const total = wins + losses;
  return total ? Math.round((wins / total) * 1000) / 10 : 0;
}

/** 카드 겉틀. 속만 갈아 끼우면 되도록 따로 둔다. */
function pcShell(handle, clan, inner) {
  return `<button class="modal-x" onclick="closeModal()" aria-label="닫기">&times;</button>
    <div class="pc-head">
      <div class="pc-id">${esc(handle)}</div>
      <div class="pc-clan">${esc(clan || '')}</div>
    </div>
    ${inner}`;
}

/**
 * 이름을 누르면 열리는 한 장.
 *
 * 성적은 이번 달이 아니라 지금까지의 전부다. 순위표는 달마다 0 에서
 * 다시 시작하지만, 이 카드는 "이 사람이 지금껏 어땠나"를 묻는 자리다.
 */
async function showPlayerCard(handle) {
  const known = careerCache[handle];
  const p = viewPlayers().find(x => x.handle === handle);
  const clanNow = p ? (p.clan && p.clan !== '-' ? p.clan : '무소속') : '';

  if (known) { openModal(pcShell(handle, known.clanText, pcBody(known))); return; }

  // 기다리는 동안에도 누구의 카드인지는 보여야 한다
  openModal(pcShell(handle, clanNow, '<div class="pc-empty">불러오는 중…</div>'));

  let d;
  try {
    d = await apiGet('/api/season?career=' + encodeURIComponent(handle));
  } catch (e) {
    openModal(pcShell(handle, clanNow, `<div class="pc-empty">${esc(e.message)}</div>`));
    return;
  }
  d.clanText = d.clan && d.clan !== '-' ? d.clan : '무소속';
  careerCache[handle] = d;
  // 기다리는 사이에 다른 카드를 열었을 수도 있다
  const open = document.querySelector('#modalContent .pc-id');
  if (!open || open.textContent !== handle) return;
  openModal(pcShell(handle, d.clanText, pcBody(d)));
}

/**
 * 선수 카드를 그림 한 장으로 저장한다.
 *
 * 화면을 그대로 찍는 것이 아니라 **캔버스에 새로 그린다.** 바깥 라이브러리를
 * 쓰지 않으려는 것이고(이 사이트는 파일 하나로 돈다), 화면 레이아웃이 바뀌어도
 * 카드 그림은 흔들리지 않게 하려는 것이다. 서버는 한 번도 부르지 않는다.
 */
const PCI = { w: 600, pad: 40 };

function pciMedal(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  // 리본 두 가닥
  ctx.globalAlpha = 0.55;
  ctx.beginPath(); ctx.moveTo(x - r * 0.52, y - r * 1.85);
  ctx.lineTo(x - r * 0.2, y - r * 0.1); ctx.lineTo(x + r * 0.2, y - r * 0.1);
  ctx.lineTo(x - r * 0.14, y - r * 1.85); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 0.35;
  ctx.beginPath(); ctx.moveTo(x + r * 0.52, y - r * 1.85);
  ctx.lineTo(x + r * 0.2, y - r * 0.1); ctx.lineTo(x - r * 0.2, y - r * 0.1);
  ctx.lineTo(x + r * 0.14, y - r * 1.85); ctx.closePath(); ctx.fill();
  // 원판과 안쪽 테두리
  ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 0.55; ctx.strokeStyle = '#1b1d17'; ctx.lineWidth = r * 0.13;
  ctx.beginPath(); ctx.arc(x, y, r * 0.67, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

/** 카드에 크게 세울 한 가지를 고른다 — 사람마다 자랑거리가 다르다. */
function pciHero(d) {
  const T = d.total || {};
  const n = (T.wins || 0) + (T.losses || 0);
  if (T.ratioRank && T.ratioRank <= 3 && n) {
    return { big: pcRatio(T.wins, T.losses) + '%', cap: '누적 승률',
             tag: `누적 승률 ${T.ratioRank}위`, medal: T.ratioRank };
  }
  if (T.rank && T.rank <= 3) {
    return { big: String(T.point), cap: '누적 점수',
             tag: `누적 순위 ${T.rank}위`, medal: T.rank };
  }
  return { big: n ? pcRatio(T.wins, T.losses) + '%' : '—', cap: '누적 승률',
           tag: `누적 ${T.rank || '-'}위 / ${T.of || 0}명`, medal: 0 };
}

/**
 * 카드 한 장을 그린다. `probe` 로 부르면 **그리지 않고 높이만** 돌려준다 —
 * 이번 달 기록이 없으면 '자주 함께한 선수' 칸이 통째로 빠지는데, 높이를
 * 고정해 두면 그만큼 아래가 텅 빈 채로 저장된다.
 */
function pcDraw(x, d, probe) {
  const F = '"Noto Sans KR","Pretendard",-apple-system,"Malgun Gothic",sans-serif';
  const T = d.total || {}, M = d.month || {};
  const L = PCI.pad;
  let y = PCI.pad + 10;
  const on = !probe;
  const line = (yy) => { if (!on) return;
    x.strokeStyle = 'rgba(255,255,255,.13)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(L, yy); x.lineTo(PCI.w - L, yy); x.stroke(); };

  x.textBaseline = 'alphabetic'; x.textAlign = 'left';
  if (on) {
    x.fillStyle = '#e8c863'; x.font = `700 15px ${F}`;
    x.fillText(d.clanText || d.clan || '무소속', L, y);
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 13px ${F}`;
    x.textAlign = 'right'; x.fillText('R6 LADDER', PCI.w - L, y); x.textAlign = 'left';
  }

  y += 46;
  if (on) { x.fillStyle = '#f2efe6'; x.font = `800 40px ${F}`; x.fillText(d.handle, L, y); }

  const hero = pciHero(d);
  y += 34;
  let tagX = L;
  if (hero.medal) {
    const col = ['', '#d9a520', '#a7b0bb', '#c0875a'][hero.medal] || '#d9a520';
    if (on) pciMedal(x, L + 11, y - 4, 11, col);
    tagX = L + 32;
  }
  x.font = `400 14px ${F}`;
  const tw = x.measureText(hero.tag).width + 20;
  if (on) {
    x.fillStyle = 'rgba(255,255,255,.10)';
    if (x.roundRect) { x.beginPath(); x.roundRect(tagX, y - 17, tw, 25, 13); x.fill(); }
    x.fillStyle = 'rgba(242,239,230,.92)'; x.fillText(hero.tag, tagX + 10, y);
  }

  y += 28; line(y);
  y += 62;
  x.font = `800 56px ${F}`;
  if (on) { x.fillStyle = '#e8c863'; x.fillText(hero.big, L, y); }
  const bw = x.measureText(hero.big).width;
  if (on) { x.fillStyle = 'rgba(242,239,230,.6)'; x.font = `400 15px ${F}`;
    x.fillText(hero.cap, L + bw + 12, y - 4); }
  y += 22; line(y);

  const cells = [
    [String(T.wins || 0), '승'], [String(T.losses || 0), '패'],
    [String(T.point || 0), '누적 점수'], [(T.rank ? T.rank + '위' : '—'), '누적 순위'],
  ];
  y += 48;
  if (on) {
    const cw = (PCI.w - L * 2) / 4;
    cells.forEach((cell, i) => {
      const cx = L + cw * i + cw / 2;
      x.textAlign = 'center';
      x.fillStyle = '#f2efe6'; x.font = `800 26px ${F}`; x.fillText(cell[0], cx, y);
      x.fillStyle = 'rgba(242,239,230,.55)'; x.font = `400 13px ${F}`; x.fillText(cell[1], cx, y + 22);
    });
    x.textAlign = 'left';
  }
  y += 46; line(y);

  y += 32;
  if (on) { x.fillStyle = 'rgba(242,239,230,.85)'; x.font = `400 16px ${F}`;
    x.fillText(`이번 달 · ${M.point || 0}점 ${M.wins || 0}승 ${M.losses || 0}패`, L, y); }

  const mates = bestMates(d.mates).slice(0, 3);
  if (mates.length) {
    y += 20; line(y);
    y += 30;
    if (on) { x.fillStyle = 'rgba(242,239,230,.6)'; x.font = `400 14px ${F}`;
      x.fillText('자주 함께한 선수', L, y); }
    y += 30;
    let mx = L;
    for (const m of mates) {
      x.font = `400 14px ${F}`;
      const w = x.measureText(`${m.handle} ${m.games}`).width + 22;
      if (mx + w > PCI.w - L) { mx = L; y += 32; }
      if (on) {
        x.fillStyle = 'rgba(255,255,255,.09)';
        if (x.roundRect) { x.beginPath(); x.roundRect(mx, y - 18, w, 27, 13); x.fill(); }
        x.fillStyle = 'rgba(242,239,230,.9)'; x.fillText(m.handle, mx + 11, y);
        const hw = x.measureText(m.handle).width;
        x.fillStyle = '#e8c863'; x.fillText(' ' + m.games, mx + 11 + hw, y);
      }
      mx += w + 8;
    }
  }

  y += 44;
  if (on) {
    x.fillStyle = 'rgba(242,239,230,.4)'; x.font = `400 13px ${F}`;
    x.fillText('r6rank.co.kr', L, y);
    // 보고 있는 달이 아니라 **지금 달**을 적는다 — 카드의 '이번 달' 칸은
    // career 응답의 month 라 늘 현재 달이다. 지난 달을 펼쳐 둔 채 저장하면
    // 11월이라 적힌 카드에 12월 성적이 담긴다.
    if (season) { x.textAlign = 'right';
      x.fillText(season.label || '', PCI.w - L, y); x.textAlign = 'left'; }
  }
  return y + PCI.pad - 6;
}

function pcCardCanvas(d) {
  const S = 2;                       // 2배로 그려 선명하게
  // 1차: 높이만 잰다. 2차: 그 높이로 진짜 그린다.
  const probe = document.createElement('canvas').getContext('2d');
  const h = Math.round(pcDraw(probe, d, true));

  const c = document.createElement('canvas');
  c.width = PCI.w * S; c.height = h * S;
  const x = c.getContext('2d');
  x.scale(S, S);

  const g = x.createLinearGradient(0, 0, PCI.w, h);
  g.addColorStop(0, '#2b2d25'); g.addColorStop(0.6, '#1b1d17'); g.addColorStop(1, '#24150f');
  x.fillStyle = g; x.fillRect(0, 0, PCI.w, h);
  const r = x.createRadialGradient(PCI.w * 0.85, -40, 10, PCI.w * 0.85, -40, PCI.w * 0.9);
  r.addColorStop(0, 'rgba(201,32,26,.34)'); r.addColorStop(1, 'rgba(201,32,26,0)');
  x.fillStyle = r; x.fillRect(0, 0, PCI.w, h);

  pcDraw(x, d, false);
  return c;
}

/**
 * 손가락으로 쓰는 기계인지 — 휴대폰·태블릿이면 참.
 *
 * **마우스가 있는지로 가른다.** 화면 폭으로 가르면 창을 좁게 띄운 PC 를
 * 휴대폰으로 보고, `maxTouchPoints` 만 보면 터치 되는 노트북이 휴대폰이 된다.
 * 둘 다 맞아야 휴대폰으로 친다.
 */
function touchOnly() {
  if (!(navigator.maxTouchPoints > 0)) return false;
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}

/**
 * 그린 그림을 내보낸다 — 휴대폰이면 공유창, PC면 클립보드, 둘 다 안 되면 저장.
 *
 * **자동으로 카톡방에 쏘는 길은 없다.** 카카오는 오픈채팅방에 글을 넣는 공식
 * API 를 주지 않는다(`CLAUDE.md` 의 카카오톡 공지 항목). 그래서 할 수 있는
 * 최선이 '한 번 눌러 공유창까지'(휴대폰) · '한 번 눌러 Ctrl+V 까지'(PC)다.
 *
 * **PC 에서는 클립보드를 먼저 쓴다(v204).** 윈도우 크롬·엣지도 `navigator.share`
 * 를 지원하므로 공유를 먼저 시도하면 PC 에서도 윈도우 공유창이 열리는데,
 * **PC 카카오톡은 그 목록에 없다** — 열려 봐야 보낼 곳이 없고, 사용자는
 * '공유했습니다' 라는 말만 보고 Ctrl+V 가 될 줄 안다. 실제로 그렇게 걸렸다.
 *
 * 저장은 **마지막 수단으로 늘 남겨둔다** — 구형 크롬(윈도우7)에는 공유도
 * 클립보드 그림 복사도 없다.
 */
async function imgSend(canvas, filename) {
  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('그림을 만들지 못했습니다.');

  const share = async () => {
    const file = new File([blob], filename, { type: 'image/png' });
    if (!(navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share)) return null;
    await navigator.share({ files: [file] });
    return '공유했습니다.';
  };
  const copy = async () => {
    if (!(navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined')) return null;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return '복사했습니다 · 카톡방에서 Ctrl+V';
  };

  // 휴대폰은 공유창부터, PC 는 클립보드부터
  for (const step of (touchOnly() ? [share, copy] : [copy, share])) {
    try {
      const msg = await step();
      if (msg) return msg;
    } catch (e) {
      // 공유창을 사용자가 닫은 것은 잘못이 아니다 — 조용히 끝낸다
      if (e && e.name === 'AbortError') return '';
      // 권한이 없거나 안 되는 브라우저 — 다음 수를 쓴다
    }
  }

  // 둘 다 안 되면 저장
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return '이미지를 저장했습니다.';
}

/* ---------- 룰렛 결과 그림 ---------- */

const RLI = { w: 760, pad: 36, lh: 30 };

/** 한 번은 높이만 재고(probe), 한 번은 그린다 — 팀 수·인원이 판마다 다르다. */
function rlDrawShare(x, d, probe) {
  const F = '"Noto Sans KR","Pretendard",-apple-system,"Malgun Gothic",sans-serif';
  const on = !probe;
  const L = RLI.pad, W = RLI.w;
  let y = RLI.pad + 8;

  if (on) {
    x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    x.fillStyle = '#e8c863'; x.font = `700 15px ${F}`;
    x.fillText('호스트 뽑기', L, y);
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 13px ${F}`;
    x.textAlign = 'right'; x.fillText('R6 LADDER', W - L, y); x.textAlign = 'left';
  }
  y += 26;
  if (on) {
    x.fillStyle = 'rgba(242,239,230,.7)'; x.font = `400 14px ${F}`;
    x.fillText(`${formatDateTime(d.ts)} · ${d.by} 님이 돌림`, L, y);
  }
  y += 14;

  const many = (d.pairs || []).length > 1;
  const byName = {};
  for (const t of d.teams || []) byName[t.name] = t.order || [];

  for (let i = 0; i < (d.pairs || []).length; i++) {
    const p = d.pairs[i];
    y += 26;
    if (on) {
      x.strokeStyle = 'rgba(255,255,255,.13)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(L, y - 14); x.lineTo(W - L, y - 14); x.stroke();
    }
    if (many) {
      if (on) { x.fillStyle = 'rgba(242,239,230,.6)'; x.font = `400 13px ${F}`;
        x.fillText(`${i + 1}경기`, L, y); }
      y += 24;
    }
    const colW = (W - L * 2 - 24) / 2;
    const top = y;
    let deepest = y;
    [p.a, p.b].forEach((nm, ci) => {
      const cx = L + ci * (colW + 24);
      let cy = top;
      const first = p.first === nm;
      if (on) {
        x.fillStyle = '#f2efe6'; x.font = `800 18px ${F}`;
        x.fillText(`${nm} TEAM`, cx, cy);
        if (first) {
          const tw = x.measureText(`${nm} TEAM`).width;
          x.font = `700 12px ${F}`;
          const lab = '선호스트';
          const lw = x.measureText(lab).width + 16;
          x.fillStyle = 'rgba(201,32,26,.85)';
          if (x.roundRect) { x.beginPath(); x.roundRect(cx + tw + 10, cy - 13, lw, 21, 10); x.fill(); }
          x.fillStyle = '#fff'; x.fillText(lab, cx + tw + 18, cy + 2);
        }
      }
      cy += 28;
      (byName[nm] || []).forEach((h, j) => {
        if (on) {
          const host = j === 0;
          x.font = `${host ? '800 17px' : '400 15px'} ${F}`;
          x.fillStyle = host ? '#e8c863' : 'rgba(242,239,230,.85)';
          x.fillText(`${j + 1}. ${h}`, cx, cy);
          if (host) {
            const hw = x.measureText(`${j + 1}. ${h}`).width;
            x.fillStyle = 'rgba(242,239,230,.45)'; x.font = `400 12px ${F}`;
            x.fillText('HOST', cx + hw + 10, cy);
          }
        }
        cy += RLI.lh;
      });
      deepest = Math.max(deepest, cy);
    });
    y = deepest;
  }

  y += 24;
  if (on) {
    x.fillStyle = 'rgba(242,239,230,.4)'; x.font = `400 13px ${F}`;
    x.fillText('r6rank.co.kr', L, y);
    x.textAlign = 'right';
    x.fillText('1순위가 못 잡으면 2순위 · 다시 돌릴 것 없습니다', W - L, y);
    x.textAlign = 'left';
  }
  return y + RLI.pad - 8;
}

function rlShareCanvas(d) {
  const S = 2;
  const probe = document.createElement('canvas').getContext('2d');
  const h = Math.round(rlDrawShare(probe, d, true));
  const c = document.createElement('canvas');
  c.width = RLI.w * S; c.height = h * S;
  const x = c.getContext('2d');
  x.scale(S, S);
  const g = x.createLinearGradient(0, 0, RLI.w, h);
  g.addColorStop(0, '#2b2d25'); g.addColorStop(0.6, '#1b1d17'); g.addColorStop(1, '#24150f');
  x.fillStyle = g; x.fillRect(0, 0, RLI.w, h);
  const r = x.createRadialGradient(RLI.w * 0.88, -40, 10, RLI.w * 0.88, -40, RLI.w * 0.8);
  r.addColorStop(0, 'rgba(201,32,26,.30)'); r.addColorStop(1, 'rgba(201,32,26,0)');
  x.fillStyle = r; x.fillRect(0, 0, RLI.w, h);
  rlDrawShare(x, d, false);
  return c;
}

async function rlShare() {
  if (!rlDraw) { showToast('아직 뽑은 판이 없습니다.'); return; }
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const msg = await imgSend(rlShareCanvas(rlDraw), `룰렛_${formatDateTime(rlDraw.ts).replace(/[: ]/g, '')}.png`);
    if (msg) showToast(msg);
  } catch (e) { showToast('그림을 만들지 못했습니다: ' + e.message); }
}

/* ---------- 사다리 결과 그림 ----------
 *
 * 룰렛 그림과 같은 틀이다(제목 줄 · 내용 · 바닥 줄). 다만 **사다리는 그림을
 * 같이 넣는다** — 이 기능의 요점이 '눈으로 따라가 확인할 수 있다'는 것이라
 * 팀 명단만 보내면 받는 사람에게는 룰렛과 다를 바가 없다.
 *
 * 긋는 규칙은 화면(`ldRenderSvg`)과 같다. 서버가 보낸 가로줄만 긋고 길도
 * 그 가로줄을 따라 걷는다 — 여기서 따로 계산하면 화면과 그림이 어긋난다.
 */
const LDI = { pad: 36, step: 22, lh: 26, edge: 44 };
const LD_A = '#f2554a';   // A 팀 길 — 어두운 화면의 --rise
const LD_B = '#e0a83c';   // B 팀 길 — 어두운 화면의 --top-rank

/**
 * 그림 너비 — 여섯 명부터는 넓힌다.
 *
 * 760px 에 여덟 줄을 세우면 칸이 92px 이 되는데 `LOTUS_MEGA` 같은 아이디가
 * 그보다 넓다. 양 끝 이름은 그림 밖으로 나가고 가운데 이름끼리는 맞닿았다.
 * 이름을 더 줄이는 쪽보다 종이를 넓히는 쪽이 읽기 좋다.
 */
function ldImgW(d) { return (d.legs || []).length >= 6 ? 900 : 760; }

/** 칸 안에 들어가게 이름을 줄인다 — 자른 티는 … 로 남긴다. */
function ldFitName(x, h, max) {
  if (x.measureText(h).width <= max) return h;
  let s = h;
  while (s.length > 1 && x.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}

/** 한 번은 높이만 재고(probe), 한 번은 그린다 — 인원·가로줄 수가 판마다 다르다. */
function ldDrawShare(x, d, probe) {
  const F = '"Noto Sans KR","Pretendard",-apple-system,"Malgun Gothic",sans-serif';
  const on = !probe;
  const L = LDI.pad, W = ldImgW(d);
  const col = (t) => (String(t).toUpperCase() === 'A' ? LD_A : LD_B);
  let y = L + 8;

  if (on) {
    x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    x.fillStyle = '#e8c863'; x.font = `700 15px ${F}`;
    x.fillText('사다리 타기', L, y);
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 13px ${F}`;
    x.textAlign = 'right'; x.fillText('R6 LADDER', W - L, y); x.textAlign = 'left';
  }
  y += 26;
  if (on) {
    x.fillStyle = 'rgba(242,239,230,.7)'; x.font = `400 14px ${F}`;
    x.fillText(`${formatDateTime(d.ts)} · ${d.by} 님이 탐`, L, y);
  }
  y += 18;

  /* ---- 사다리 ---- */
  const legs = d.legs || [];
  const n = legs.length;
  const rungs = d.rungs || [];
  const rows = Math.max(1, rungs.reduce((m, r) => Math.max(m, r[0]), -1) + 1);
  // 두 명일 때 640px 짜리 한 칸이 되지 않도록 칸 너비에 뚜껑을 씌운다
  const GAP = Math.min(150, Math.floor((W - L * 2 - LDI.edge * 2) / Math.max(1, n - 1)));
  const x0 = Math.round((W - GAP * (n - 1)) / 2);
  const top = y + 34;                        // 위 이름 자리를 띄우고 시작
  const bot = top + LDI.step * (rows + 1);
  const px = (c) => x0 + GAP * c;
  const py = (r) => top + LDI.step * (r + 1);

  if (on) {
    // 뼈대 — 화면과 같은 색, 같은 굵기
    x.strokeStyle = '#5c6150'; x.lineWidth = 2.5; x.lineCap = 'round';
    for (let c = 0; c < n; c++) {
      x.beginPath(); x.moveTo(px(c), top); x.lineTo(px(c), bot); x.stroke();
    }
    for (const [r, c] of rungs) {
      x.beginPath(); x.moveTo(px(c), py(r)); x.lineTo(px(c + 1), py(r)); x.stroke();
    }

    // 길 — 사람마다 조금씩 어긋나게 그어야 겹치는 구간에서 둘 다 보인다
    const SHIFT = n <= 4 ? 3.4 : 2.6;
    const res = d.result || [];
    x.lineWidth = 3; x.lineJoin = 'round';
    res.forEach((r, k) => {
      const start = legs.indexOf(r.handle);
      if (start < 0) return;
      const off = (k - (res.length - 1) / 2) * SHIFT;
      const qx = (c) => px(c) + off, qy = (v) => v + off;
      const pts = [[qx(start), top]];
      let at = start;
      for (let row = 0; row < rows; row++) {
        const right = rungs.some(([rr, cc]) => rr === row && cc === at);
        const left  = rungs.some(([rr, cc]) => rr === row && cc === at - 1);
        if (!right && !left) continue;
        const to = right ? at + 1 : at - 1;
        pts.push([qx(at), qy(py(row))], [qx(to), qy(py(row))]);
        at = to;
      }
      pts.push([qx(at), bot]);
      x.strokeStyle = col(r.team);
      x.beginPath();
      pts.forEach((p, j) => (j ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
      x.stroke();
    });

    // 위에는 이름, 아래에는 팀표 — 색을 못 가려도 A·B 글자가 답을 말한다
    x.textAlign = 'center';
    x.fillStyle = 'rgba(242,239,230,.75)'; x.font = `700 12px ${F}`;
    // 칸 폭과 양 끝 여백 중 좁은 쪽에 맞춘다 — 맨 끝 이름이 그림 밖으로 나가면 안 된다
    const nameMax = Math.min(GAP - 10, (x0 - L) * 2 - 6);
    legs.forEach((h, i) => x.fillText(ldFitName(x, h, nameMax), px(i), top - 14));
    x.font = `700 14px ${F}`;
    (d.labels || []).forEach((t, i) => { x.fillStyle = col(t); x.fillText(String(t), px(i), bot + 22); });
    x.textAlign = 'left';
  }
  y = bot + 42;

  /* ---- 두 팀 ---- */
  y += 20;
  if (on) {
    x.strokeStyle = 'rgba(255,255,255,.13)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(L, y - 16); x.lineTo(W - L, y - 16); x.stroke();
  }
  const colW = (W - L * 2 - 24) / 2;
  const head = y;
  let deepest = y;
  ['A', 'B'].forEach((t, ci) => {
    const cx = L + ci * (colW + 24);
    let cy = head;
    if (on) { x.fillStyle = col(t); x.font = `800 18px ${F}`; x.fillText(`${t} TEAM`, cx, cy); }
    cy += 28;
    (d.result || []).filter(r => r.team === t).sort((a, b) => a.slot - b.slot).forEach(r => {
      if (on) {
        x.fillStyle = 'rgba(242,239,230,.85)'; x.font = `400 15px ${F}`;
        x.fillText(r.handle, cx, cy);
      }
      cy += LDI.lh;
    });
    deepest = Math.max(deepest, cy);
  });
  y = deepest + 18;

  if (on) {
    x.fillStyle = 'rgba(242,239,230,.4)'; x.font = `400 13px ${F}`;
    x.fillText('r6rank.co.kr', L, y);
    x.textAlign = 'right';
    x.fillText('사다리는 서버가 긋고 서버가 읽습니다', W - L, y);
    x.textAlign = 'left';
  }
  return y + LDI.pad - 8;
}

function ldShareCanvas(d) {
  const S = 2;
  const W = ldImgW(d);
  const probe = document.createElement('canvas').getContext('2d');
  const h = Math.round(ldDrawShare(probe, d, true));
  const c = document.createElement('canvas');
  c.width = W * S; c.height = h * S;
  const x = c.getContext('2d');
  x.scale(S, S);
  const g = x.createLinearGradient(0, 0, W, h);
  g.addColorStop(0, '#2b2d25'); g.addColorStop(0.6, '#1b1d17'); g.addColorStop(1, '#24150f');
  x.fillStyle = g; x.fillRect(0, 0, W, h);
  const r = x.createRadialGradient(W * 0.88, -40, 10, W * 0.88, -40, W * 0.8);
  r.addColorStop(0, 'rgba(201,32,26,.30)'); r.addColorStop(1, 'rgba(201,32,26,0)');
  x.fillStyle = r; x.fillRect(0, 0, W, h);
  ldDrawShare(x, d, false);
  return c;
}

async function ldShare() {
  if (!ldDraw) { showToast('아직 탄 사다리가 없습니다.'); return; }
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const msg = await imgSend(ldShareCanvas(ldDraw), `사다리_${formatDateTime(ldDraw.ts).replace(/[: ]/g, '')}.png`);
    if (msg) showToast(msg);
  } catch (e) { showToast('그림을 만들지 못했습니다: ' + e.message); }
}

/**
 * 선수 카드를 내보낸다 — 룰렛·사다리와 같은 길(`imgSend`)을 쓴다.
 *
 * 한때 여기만 `toDataURL` 로 내려받았다. 단추에는 '공유하기' 라고 적혀 있는데
 * 휴대폰에서 눌러도 공유창이 안 뜨고 파일만 떨어졌다 — 글과 동작이 달랐다.
 */
async function pcSaveImage(handle) {
  const d = careerCache[handle];
  if (!d) { showToast('카드를 아직 다 불러오지 못했습니다.'); return; }
  try {
    // 글꼴이 아직 안 올라왔으면 네모로 찍힌다. 올라올 때까지 기다린다.
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const msg = await imgSend(pcCardCanvas(d), `${handle}.png`);
    if (msg) showToast(msg);
  } catch (e) {
    showToast('카드를 만들지 못했습니다: ' + e.message);
  }
}

/** 'N전 N승 N패' 한 줄. 두 기간이 같은 모양으로 보여야 눈이 바로 견준다. */
function recHtml(wins, losses) {
  return `<b>${wins + losses}</b><span class="pc-u">전</span>`
    + `<b class="w">${wins}</b><span class="pc-u">승</span>`
    + `<b class="l">${losses}</b><span class="pc-u">패</span>`;
}

/**
 * 이번 달 한 줄 · 전체 누적 한 줄. 카드 안 모든 칸이 같은 모양을 쓴다.
 * name 을 주면 한 칸 안에 묶음이 둘 이상이라는 뜻이다 — 맨 왼쪽에 이름을 한 번 적는다.
 */
function pcTwoRows(now, all, name) {
  const row = (first, label, c) => `
    <div class="pc-rank-row">
      ${name ? `<span class="pc-rank-g">${first ? name : ''}</span>` : ''}
      <span class="pc-rank-t wide">${label}</span>
      <span class="pc-rank-v${c.v2 ? ' lead' : ''}">${c.v}</span>
      ${c.v2 ? `<span class="pc-rank-d">·</span><span class="pc-rank-v">${c.v2}</span>` : ''}
      ${c.x ? `<span class="pc-rank-x">${c.x}</span>` : ''}
    </div>`;
  const rows = row(true, '이번 달', now) + row(false, '전체 누적', all);
  return name ? `<div class="pc-grp">${rows}</div>` : rows;
}

/**
 * 등수와, 그 등수를 매긴 값을 한 줄에 붙인다.
 * '1위' 와 '38점' 은 같은 것을 두 가지로 말한 것이라 칸을 따로 둘 까닭이 없다 —
 * 칸을 반으로 줄이면 카드도 그만큼 짧아진다.
 */
function pcPair(cell, v2) {
  // 등수가 없는 달은 값도 빈 줄이다. '— · —' 는 줄만 지저분해진다.
  return { v: cell.v, v2: cell.ok === false ? '' : v2, x: cell.x };
}

/** 승률 한 칸. 한 판도 안 뛴 달은 0% 가 아니라 비워 둔다 — 다 졌다는 뜻으로 읽힌다. */
function pcPctCell(wins, losses) {
  return wins + losses
    ? { v: `<b>${pcRatio(wins, losses)}</b><span class="pc-u">%</span>` }
    : { v: '<b class="none">—</b>', x: '경기 기록 없음' };
}

/** 등수 한 칸 — 값과, 오른쪽에 붙는 '몇 명 중' */
function pcRankCell(rank, tied, of) {
  return {
    v: rank ? `<b>${rank}</b><span class="pc-u">위</span>` : '<b class="none">—</b>',
    x: rank ? `${of}명 중${tied ? ' · 동점' : ''}` : '경기 기록 없음',
    ok: !!rank,
  };
}

/** 이 판수에 못 미치는 달은 그래프에서 뺀다. */
const PT_MIN_GAMES = 10;

/**
 * 달마다의 **승률**을 작은 꺾은선 하나로. 뛴 달이 둘 이상일 때만 그린다 —
 * 점 하나짜리 그래프는 아무것도 말해주지 않는다.
 *
 * **포인트로 그리면 안 된다(v206).** 두 가지가 겹쳐 무조건 내리막이 된다.
 *   · 승리 점수를 3점에서 2점으로 내렸다 — 같은 실력도 지난달보다 낮게 찍힌다.
 *   · 진행 중인 달은 아직 안 끝났다 — 마지막 점이 늘 바닥이다.
 * 실제로 Rambo702 는 포인트가 221→231→112→38 로 떨어지는 동안 승률은
 * 43.6→51.9→53.8→67.9 로 올랐다. 그래프가 사실과 **정반대**를 말하고 있었다.
 * 승률은 규칙이 바뀌어도, 달이 덜 끝났어도 같은 잣대다.
 *
 * 세로축은 0 이 아니라 **5할을 품는 좁은 칸**으로 잡는다. 승률은 보통 40~70%에
 * 모여 있어 0 부터 그리면 모든 달이 한 줄로 눌린다. 대신 5할 기준선을 그어
 * '위냐 아래냐'를 먼저 읽게 한다.
 * 진행 중인 달은 점을 속이 빈 동그라미로 둔다.
 *
 * **판수가 적은 달은 뺀다(`PT_MIN_GAMES`).** 3승 0패인 달 하나가 눈금을 100%까지
 * 끌어올려 나머지 달을 한 줄로 눌러 버린다. 더구나 **매달 1~3일에는 모든 회원이
 * 그 꼴**이라 한 달에 한 번씩 그래프가 망가진다. 뺀 달의 성적은 카드 위쪽
 * '이번 달' 칸에 그대로 있으므로 사라지는 값은 없다.
 */
function pcTrend(months) {
  const all = (months || []).filter(m => (m.wins + m.losses) > 0);
  const ms = all.filter(m => (m.wins + m.losses) >= PT_MIN_GAMES);
  const cut = all.length - ms.length;
  if (ms.length < 2) return '';
  const W = 280, H = 76, P = 8;
  const rate = (m) => (m.wins / (m.wins + m.losses)) * 100;
  const rs = ms.map(rate);
  // 적어도 40~60 은 늘 보이게 둔다 — 5할 선이 칸 밖으로 나가면 기준이 사라진다
  const lo = Math.max(0, Math.min(40, Math.floor(Math.min(...rs) / 5) * 5));
  const hi = Math.min(100, Math.max(60, Math.ceil(Math.max(...rs) / 5) * 5));
  const xs = (i) => P + (W - P * 2) * (ms.length === 1 ? 0.5 : i / (ms.length - 1));
  const ys = (v) => H - P - (H - P * 2) * ((v - lo) / (hi - lo));
  const pts = ms.map((m, i) => [xs(i), ys(rate(m))]);
  const base = ys(50);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  // 5할 선까지만 칠한다 — 바닥까지 칠하면 '많다/적다'로 읽혀 승률과 안 맞는다
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${base.toFixed(1)}
                L${pts[0][0].toFixed(1)} ${base.toFixed(1)} Z`;
  const dots = pts.map((p, i) => {
    const m = ms[i];
    return `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4"
      class="pt-dot${m.live ? ' live' : ''}"><title>${esc(m.label)} · ${pcRatio(m.wins, m.losses)}% (${m.wins}승 ${m.losses}패) · ${m.point}점</title></circle>`;
  }).join('');
  const labs = ms.map((m, i) =>
    `<span style="left:${(xs(i) / W * 100).toFixed(1)}%">${esc(String(m.id).slice(5))}월</span>`).join('');
  return `<div class="pc-sec">
    <div class="pc-sec-h">달마다 승률
      <span class="pc-sec-note">점선이 5할${cut ? ` · ${PT_MIN_GAMES}경기 미만인 달은 뺌` : ''} · 점에 올리면 자세히</span></div>
    <div class="pc-trend">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="달마다 승률 추이">
        <path d="${area}" class="pt-area"/>
        <line x1="${P}" y1="${base.toFixed(1)}" x2="${W - P}" y2="${base.toFixed(1)}" class="pt-base"/>
        <path d="${line}" class="pt-line"/>${dots}
      </svg>
      <div class="pt-x">${labs}</div>
    </div>
  </div>`;
}

function pcBody(d) {
  // 지난 판에서 올린 서버가 아직 섞여 있을 수 있다. 없으면 누적만 채운다.
  const T = d.total || {
    point: d.point, wins: d.wins, losses: d.losses,
    rank: d.rank, tied: d.tied, of: d.of,
    ratioRank: d.ratioRank, ratioTied: d.ratioTied, ratioOf: d.ratioOf,
  };
  const M = d.month || {
    point: 0, wins: 0, losses: 0,
    rank: null, tied: false, of: 0,
    ratioRank: null, ratioTied: false, ratioOf: 0,
  };
  const mates = bestMates(d.mates);

  const mateRows = mates.length
    ? mates.map((x, i) => `<div class="pc-mate">
        <span class="pc-medal m${i + 1}">${i + 1}</span>
        <span class="pc-mate-id who-id" data-pcard="${esc(x.handle)}" role="button" tabindex="0">${esc(x.handle)}</span>
        <span class="pc-mate-rec">함께 ${x.games}전 <b class="w">${x.wins}승</b> <b class="l">${x.losses}패</b></span>
        <span class="pc-mate-pct${x.games >= MATE_MIN_GAMES ? '' : ' thin'}">${x.pct}%</span>
      </div>`).join('')
    : '<div class="pc-empty">이번 달에는 아직 같은 편으로 뛴 기록이 없습니다.</div>';

  const thin = mates.some(x => x.games < MATE_MIN_GAMES);

  return `
    <div class="pc-grid">
      <div class="pc-cell pc-wide">
        <div class="pc-k">RANK</div>
        ${pcTwoRows(
          pcPair(pcRankCell(M.rank, M.tied, M.of), `<b>${M.point}</b><span class="pc-u">점</span>`),
          pcPair(pcRankCell(T.rank, T.tied, T.of), `<b>${T.point}</b><span class="pc-u">점</span>`),
          '포인트')}
        ${pcTwoRows(
          pcPair(pcRankCell(M.ratioRank, M.ratioTied, M.ratioOf), pcPctCell(M.wins, M.losses).v),
          pcPair(pcRankCell(T.ratioRank, T.ratioTied, T.ratioOf), pcPctCell(T.wins, T.losses).v),
          '승률')}
      </div>
      <div class="pc-cell pc-wide">
        <div class="pc-k">전적</div>
        ${pcTwoRows({ v: `<span class="pc-rec">${recHtml(M.wins, M.losses)}</span>` },
                    { v: `<span class="pc-rec">${recHtml(T.wins, T.losses)}</span>` })}
      </div>
    </div>

    <div class="pc-sec">
      <div class="pc-sec-h">궁합 BEST ${MATE_TOP}
        <span class="pc-sec-note">이번 달 · 같은 편으로 뛰었을 때</span></div>
      ${mateRows}
      ${thin ? `<div class="pc-foot">${MATE_MIN_GAMES}경기 미만은 표본이 적어 흐리게 두었습니다.</div>` : ''}
    </div>
    ${pcTrend(d.months)}
    <div class="pc-foot">궁합은 이번 달 기록입니다 · 취소된 경기는 빠집니다.</div>
    <div class="pc-save">
      <button type="button" class="btn-share" data-pcsave="${esc(d.handle || '')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M8 8l4-4 4 4"/><path d="M4 14v4a2 2 0 002 2h12a2 2 0 002-2v-4"/></svg>선수 카드 공유하기</button>
    </div>`;
}

/** 이름을 누르는 길은 화면마다 따로 두지 않는다. 문서 한 곳에서 받는다. */
function initWhoCard() {
  document.addEventListener('click', (e) => {
    const m = e.target.closest && e.target.closest('[data-msshare]');
    if (m) { e.preventDefault(); msShare(m.getAttribute('data-msshare')); }
  });

  // 카드 저장 단추. 카드가 모달 안에서 다시 그려지므로 문서에서 한 번만 받는다.
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-pcsave]');
    if (b) { e.preventDefault(); e.stopPropagation(); pcSaveImage(b.getAttribute('data-pcsave')); }
  });

  const open = (el) => {
    const h = el.getAttribute('data-pcard');
    if (h) showPlayerCard(h);
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-pcard]');
    if (el) { e.preventDefault(); open(el); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest && e.target.closest('[data-pcard]');
    if (el) { e.preventDefault(); open(el); }
  });
}

/**
 * 화면에 보이는 연승·연패.
 *
 * 연패는 몇 번을 졌든 -1 로만 보여준다. 진 것은 알려주되 얼마나 오래
 * 졌는지까지 남들 화면에 걸어둘 이유는 없다. 점수와 순위 계산에 쓰는
 * 실제 값(p.streak)은 그대로 두고, 보여줄 때만 눌러 담는다.
 * 줄 세울 때도 같은 값을 써서 보이는 것과 세우는 것이 어긋나지 않게 한다.
 */
function shownStreak(p) {
  return p.streak < 0 ? -1 : p.streak;
}

function sortedPlayers() {
  const arr = [...viewPlayers()];
  arr.sort((a, b) => {
    let av, bv;
    switch (sortKey) {
      case 'handle': return sortDir * a.handle.toLowerCase().localeCompare(b.handle.toLowerCase());
      case 'clan':   return sortDir * a.clan.toLowerCase().localeCompare(b.clan.toLowerCase());
      case 'point':  av = a.point; bv = b.point; break;
      case 'game':   av = a.wins + a.losses; bv = b.wins + b.losses; break;
      case 'win':    av = a.wins; bv = b.wins; break;
      case 'loss':   av = a.losses; bv = b.losses; break;
      case 'ratio':  av = ratio(a); bv = ratio(b); break;
      case 'streak': av = shownStreak(a); bv = shownStreak(b); break;
      default:       av = a.point; bv = b.point;
    }
    return sortDir * (av - bv);
  });
  return arr;
}

/* ---------- 렌더 ---------- */

/**
 * 머리글 아래 시즌 요약 띠.
 *
 * 보고 있는 달을 따라간다 — 순위표가 10월을 보여주는데 띠만 11월이면
 * 거짓말이 된다. 지난 달을 보고 있으면 남은 날 대신 '마감'이라 적는다.
 */
function renderSeasonStrip() {
  const el = document.getElementById('seasonStrip');
  if (!el) return;
  const s = viewSeason();
  if (!s) { el.hidden = true; return; }
  el.hidden = false;

  const live = isLiveView();
  el.classList.toggle('closed', !live);

  const games = viewMatches().filter(m => !m.voidedAt).length;
  document.getElementById('ssSeason').textContent  = s.label || s.id || '—';
  document.getElementById('ssPlayers').innerHTML   = viewPlayers().length + '<em>명</em>';
  document.getElementById('ssMatches').innerHTML   = games + '<em>판</em>';

  const kEl = document.getElementById('ssLeftK');
  const vEl = document.getElementById('ssLeft');
  if (!live || !s.endsAt) {
    kEl.textContent = '시즌';
    vEl.textContent = '마감';
    return;
  }
  // 남은 날은 '밤 몇 시'가 아니라 '며칠 남았나'다. 하루를 올림해서
  // 마감일 당일에도 1일로 보이게 한다 — 0일은 이미 끝난 것처럼 읽힌다.
  const left = Math.max(0, Math.ceil((s.endsAt - Date.now()) / 86400000));
  kEl.textContent = '마감까지';
  vEl.innerHTML = left + '<em>일</em>';
}

function renderStanding() {
  renderSeasonStrip();
  // 11월부터 Game·Loss·Ratio·Streak 칸을 걷어낸다. 칸을 지우지 않고 감추는
  // 까닭은 10월까지는 그대로 보여야 하기 때문이다 — 머리글과 칸이 한 스위치로
  // 같이 움직인다.
  document.body.classList.toggle('rule-v2', ruleNow());
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const tbody = document.querySelector('#standingTable tbody');
  const ranked = sortedPlayers().map((p, i) => ({ ...p, rank: i + 1 }));
  const medals = medalRanks(viewPlayers());
  const filtered = q
    ? ranked.filter(p => p.handle.toLowerCase().includes(q) || p.clan.toLowerCase().includes(q))
    : ranked;

  tbody.innerHTML = filtered.map(p => {
    // 연승은 5부터 배지를 달아 치켜세운다. 연패에는 배지를 달지 않고,
    // 몇 연패든 -1 로만 적는다.
    const st = shownStreak(p);
    let streakCell;
    if (st >= 5)     streakCell = `<span class="up-badge">▲ +${st}(UP)</span>`;
    else if (st > 0) streakCell = `<span class="streak-pos">+${st}</span>`;
    else if (st < 0) streakCell = `<span class="streak-neg">${st}</span>`;
    else             streakCell = '0';
    // 상위 등수는 STANDING 표에서만 색을 달리한다 (2페이지 순위표는 그대로 둔다)
    const topRow = p.rank <= STANDING_HIGHLIGHT ? ' class="top-rank-row"' : '';
    return `<tr${topRow}>
      <td class="rank-cell ${medalClass(p.rank)}">${p.rank}</td>
      <td>${whoName(p.handle)}${medalIcon(medals.get(p.handle))}</td>
      <td class="clan-tag">${esc(p.clan)}</td>
      <td>${p.point}</td>
      <td class="game-txt">${p.wins + p.losses}</td>
      <td class="win-txt">${p.wins}</td>
      <td class="loss-txt">${p.losses}</td>
      <td class="ratio-txt">${ratio(p)}%</td>
      <td class="streak-txt">${streakCell}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="9" class="log-empty">검색 결과 없음</td></tr>';

  document.querySelectorAll('#standingTable th').forEach(th => {
    th.classList.toggle('sorted', th.dataset.key === sortKey);
  });
}

/**
 * 그 달에 가장 길게 이어간 연승.
 *
 * 순위표의 Streak 칸은 '지금 이어가는 중'인 연승이라, 한 번 지면 0 으로
 * 돌아간다. 여기서 보려는 것은 그 달 안에서 세운 최고 기록이므로 경기를
 * 처음부터 되짚어 가장 길었던 구간을 찾는다.
 *
 * 세는 규칙은 서버(api/match.js)와 같다 — 이긴 경기는 이어 붙이고 진
 * 경기에서 끊는다. 늦은 참석자는 전적에 들어가지 않으므로 연승을 끊지도
 * 잇지도 않는다. 취소된 경기는 없던 일로 친다.
 */
function bestStreaks() {
  const order = viewMatches()
    .filter(m => !m.voidedAt)
    .slice()
    .sort((a, b) => (a.ts - b.ts) || ((a.id || 0) - (b.id || 0)));

  const run = new Map();    // 지금 이어지고 있는 연승
  const best = new Map();   // 그 달의 최고 기록
  const mark = (handle, won) => {
    const n = won ? (run.get(handle) || 0) + 1 : 0;
    run.set(handle, n);
    if (n > (best.get(handle) || 0)) best.set(handle, n);
  };

  for (const m of order) {
    for (const w of (m.winners || [])) if (w && w.handle) mark(w.handle, true);
    for (const h of (m.losers || [])) if (h) mark(h, false);
  }

  // 명단에서 빠진 사람(지워진 계정)은 빼고, 이겨본 적 없는 사람도 뺀다
  return viewPlayers()
    .map(p => ({ ...p, best: best.get(p.handle) || 0 }))
    .filter(p => p.best > 0)
    .sort((a, b) => b.best - a.best || b.wins - a.wins || a.handle.localeCompare(b.handle))
    .slice(0, TOP_N);
}

function renderTop5() {
  const list = viewPlayers();
  const byPoint = [...list].sort((a, b) => b.point - a.point).slice(0, TOP_N);

  // 메달은 이 표의 자리 그대로다 — 여기 1위가 곧 POINT 1위라 순위표와 같다.
  // 다만 0점에는 안 단다(매달 1일에는 모두 0점이다).
  document.getElementById('topPointBody').innerHTML = byPoint.map((p, i) => `
    <tr><td class="rank-cell ${medalClass(i + 1)}">${i + 1}</td>
    <td>${whoName(p.handle)}${p.point > 0 ? medalIcon(i + 1) : ''}</td>
    <td class="clan-tag">${esc(p.clan)}</td><td>${p.point}</td>
    <td class="win-txt">${p.wins}</td></tr>`).join('');

  const streakBody = document.getElementById('topStreakBody');
  if (streakBody) {
    streakBody.innerHTML = bestStreaks().map((p, i) => `
      <tr><td class="rank-cell ${medalClass(i + 1)}">${i + 1}</td>
      <td>${whoName(p.handle)}${medalIcon(i + 1)}</td>
      <td class="clan-tag">${esc(p.clan)}</td>
      <td><span class="streak-pos">${p.best}연승</span></td>
      <td class="win-txt">${p.wins}</td></tr>`).join('')
      || '<tr><td colspan="5" class="log-empty">아직 연승 기록이 없습니다.</td></tr>';
  }

  // 승률은 **이번 달 RATIO_MIN_GAMES 경기 이상** 치른 선수만 대상으로 한다.
  // 판수가 적으면 승률이 실력이 아니라 운을 재기 때문이다(위 상수의 설명).
  // 승률이 같으면 승수가 많은 쪽을 위로 둔다. 1승 0패와 9승 0패는 같은 100%지만
  // 무게가 다르기 때문이다.
  const byRatio = list
    .filter(p => p.wins + p.losses >= RATIO_MIN_GAMES)
    .sort((a, b) => ratio(b) - ratio(a) || b.wins - a.wins || a.handle.localeCompare(b.handle))
    .slice(0, TOP_N);

  const ratioBody = document.getElementById('topRatioBody');
  if (ratioBody) {
    ratioBody.innerHTML = byRatio.map((p, i) => `
      <tr><td class="rank-cell ${medalClass(i + 1)}">${i + 1}</td>
      <td>${whoName(p.handle)}${medalIcon(i + 1)}</td>
      <td class="clan-tag">${esc(p.clan)}</td>
      <td>${ratio(p)}%</td>
      <td class="win-txt">${p.wins}</td></tr>`).join('')
      || `<tr><td colspan="5" class="log-empty">아직 이번 달 ${RATIO_MIN_GAMES}경기를 채운 선수가 없습니다.</td></tr>`;
  }
}

/**
 * 명예의 전당 — 마감된 달의 1·2·3위.
 *
 * 값은 시즌을 닫을 때 `season_standings` 에 저장해 둔 것을 `/api/season` 이
 * 그대로 실어 보낸다. 시즌 목록은 화면이 어차피 한 번 받아오므로 **요청이
 * 늘지 않는다.** 이번 달은 아직 안 끝나서 올라오지 않는다 — 끝나야 기록이다.
 *
 * 달이 쌓이면 가로로 늘어나므로 최근 것부터 HOF_MAX 개만 보여준다.
 */
const HOF_MAX = 12;

function renderHallOfFame() {
  const panel = document.getElementById('hofPanel');
  const grid = document.getElementById('hofGrid');
  if (!panel || !grid) return;

  const done = (seasons || [])
    .filter(s => s.closedAt && (s.top3 || []).length)
    .sort((a, b) => (b.startsAt || 0) - (a.startsAt || 0))
    .slice(0, HOF_MAX);

  panel.hidden = !done.length;
  if (!done.length) return;

  grid.innerHTML = done.map(s => {
    const t = s.top3;
    const first = t[0];
    const rest = t.slice(1).map(p => `<div class="hcard-r">${medalIcon(p.rank)}
      ${whoName(p.handle)}<i>${p.point}</i></div>`).join('');
    return `<div class="hcard">
      <div class="hcard-m">${esc(s.label)} · ${s.matches || 0}경기</div>
      <div class="hcard-1">${medalIcon(1)}<b>${whoName(first.handle)}</b>
        <span class="hsub">${first.point}점 · ${first.wins}승 ${first.losses}패</span></div>
      ${rest}
      <div class="hcard-b"><button type="button" class="btn-share" data-msshare="${esc(s.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M8 8l4-4 4 4"/><path d="M4 14v4a2 2 0 002 2h12a2 2 0 002-2v-4"/></svg>월 결산 공유하기</button></div>
    </div>`;
  }).join('');
}

/* ---------- 월간 결산 그림 ---------- */

const MSI = { w: 760, pad: 38 };

/** 그 달 기록에서 결산거리를 뽑는다 — 최다 출전·최다 연승·가장 많이 붙은 짝 */
function msStats(detail) {
  const H = (e) => (e && typeof e === 'object' ? e.handle : e);
  const ms = (detail.matches || []).filter(m => !m.voidedAt)
    .sort((a, b) => (a.ts - b.ts) || ((a.id || 0) - (b.id || 0)));
  const games = new Map(), run = new Map(), best = new Map(), pair = new Map();
  const bump = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (const m of ms) {
    const W = (m.winners || []).map(H), L = (m.losers || []).map(H);
    for (const h of W.concat(L)) bump(games, h, 1);
    for (const h of W) { const n = (run.get(h) || 0) + 1; run.set(h, n);
      if (n > (best.get(h) || 0)) best.set(h, n); }
    for (const h of L) run.set(h, 0);
    for (const side of [W, L]) {
      for (let i = 0; i < side.length; i++) for (let j = i + 1; j < side.length; j++)
        bump(pair, [side[i], side[j]].sort().join(' + '), 1);
    }
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  return { n: ms.length, games: top(games), streak: top(best), pair: top(pair) };
}

function msDraw(x, s, st, probe) {
  const F = '"Noto Sans KR","Pretendard",-apple-system,"Malgun Gothic",sans-serif';
  const on = !probe, L = MSI.pad, W = MSI.w;
  let y = MSI.pad + 10;
  if (on) {
    x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    x.fillStyle = '#e8c863'; x.font = `700 15px ${F}`; x.fillText('월간 결산', L, y);
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 13px ${F}`;
    x.textAlign = 'right'; x.fillText('R6 LADDER', W - L, y); x.textAlign = 'left';
  }
  y += 46;
  if (on) { x.fillStyle = '#f2efe6'; x.font = `800 34px ${F}`; x.fillText(s.label, L, y); }
  y += 26;
  if (on) { x.fillStyle = 'rgba(242,239,230,.6)'; x.font = `400 15px ${F}`;
    x.fillText(`${st.n}경기`, L, y); }

  y += 22;
  const line = (yy) => { if (!on) return; x.strokeStyle = 'rgba(255,255,255,.13)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(L, yy); x.lineTo(W - L, yy); x.stroke(); };
  line(y);

  const top3 = s.top3 || [];
  const cols = ['#d9a520', '#a7b0bb', '#c0875a'];
  top3.forEach((p, i) => {
    y += i === 0 ? 56 : 46;
    if (!on) return;
    pcMedalOn(x, L + 13, y - 7, i === 0 ? 14 : 11, cols[i]);
    x.fillStyle = i === 0 ? '#f2efe6' : 'rgba(242,239,230,.88)';
    x.font = `${i === 0 ? '800 27px' : '700 20px'} ${F}`;
    x.fillText(p.handle, L + 38, y);
    const hw = x.measureText(p.handle).width;
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 14px ${F}`;
    x.fillText(`${p.clan || ''}`, L + 44 + hw, y);
    x.textAlign = 'right'; x.fillStyle = '#e8c863'; x.font = `800 ${i === 0 ? 24 : 18}px ${F}`;
    x.fillText(`${p.point}점`, W - L, y);
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 13px ${F}`;
    x.fillText(`${p.wins}승 ${p.losses}패`, W - L, y + 19);
    x.textAlign = 'left';
  });

  y += 34; line(y);
  const rows = [
    ['최다 출전', st.games, (v) => `${v}경기`],
    ['최다 연승', st.streak, (v) => `${v}연승`],
    ['가장 많이 한 팀', st.pair, (v) => `${v}번`],
  ].filter(r => r[1]);
  rows.forEach(([k, ent, fmt]) => {
    y += 36;
    if (!on) return;
    x.fillStyle = 'rgba(242,239,230,.5)'; x.font = `400 14px ${F}`; x.fillText(k, L, y);
    x.fillStyle = '#f2efe6'; x.font = `700 17px ${F}`; x.fillText(ent[0], L + 130, y);
    x.textAlign = 'right'; x.fillStyle = '#e8c863'; x.font = `700 16px ${F}`;
    x.fillText(fmt(ent[1]), W - L, y); x.textAlign = 'left';
  });

  y += 40;
  if (on) { x.fillStyle = 'rgba(242,239,230,.4)'; x.font = `400 13px ${F}`;
    x.fillText('r6rank.co.kr', L, y); }
  return y + MSI.pad - 8;
}

/** 캔버스에 메달 하나 — 카드와 결산이 같은 모양을 쓴다 */
function pcMedalOn(x, cx, cy, r, color) { pciMedal(x, cx, cy, r, color); }

function msCanvas(s, st) {
  const S = 2;
  const probe = document.createElement('canvas').getContext('2d');
  const h = Math.round(msDraw(probe, s, st, true));
  const c = document.createElement('canvas');
  c.width = MSI.w * S; c.height = h * S;
  const x = c.getContext('2d'); x.scale(S, S);
  const g = x.createLinearGradient(0, 0, MSI.w, h);
  g.addColorStop(0, '#2b2d25'); g.addColorStop(0.6, '#1b1d17'); g.addColorStop(1, '#24150f');
  x.fillStyle = g; x.fillRect(0, 0, MSI.w, h);
  const r = x.createRadialGradient(MSI.w * 0.88, -40, 10, MSI.w * 0.88, -40, MSI.w * 0.8);
  r.addColorStop(0, 'rgba(201,32,26,.30)'); r.addColorStop(1, 'rgba(201,32,26,0)');
  x.fillStyle = r; x.fillRect(0, 0, MSI.w, h);
  msDraw(x, s, st, false);
  return c;
}

async function msShare(id) {
  const s = (seasons || []).find(v => v.id === id);
  if (!s) { showToast('그 달을 찾지 못했습니다.'); return; }
  try {
    showToast('결산을 만드는 중…');
    const detail = await loadSeasonDetail(id);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const msg = await imgSend(msCanvas(s, msStats(detail)), `결산_${id}.png`);
    if (msg) showToast(msg);
  } catch (e) { showToast('결산을 만들지 못했습니다: ' + e.message); }
}

/** 클랜별 합산 순위. 소속 선수들의 포인트·승·패를 더한다. */
function clanStandings() {
  const map = new Map();
  for (const p of viewPlayers()) {
    const clan = (p.clan || '').trim();
    // '-' 는 클랜이 아니라 무소속 표시라 순위에서 뺀다
    if (!clan || clan === '-') continue;
    if (!map.has(clan)) map.set(clan, { clan, members: 0, point: 0, wins: 0, losses: 0 });
    const c = map.get(clan);
    c.members++;
    c.point += p.point;
    c.wins += p.wins;
    c.losses += p.losses;
  }

  const list = [...map.values()].sort((a, b) =>
    b.point - a.point || b.wins - a.wins || a.losses - b.losses || a.clan.localeCompare(b.clan));

  // 전적이 같으면 같은 등수를 준다. 5위에 동률이 걸리면 그 클랜들을 모두 보여준다.
  list.forEach((c, i) => {
    const prev = list[i - 1];
    const same = prev && prev.point === c.point && prev.wins === c.wins && prev.losses === c.losses;
    c.rank = same ? prev.rank : i + 1;
    if (same) { prev.tied = true; c.tied = true; }
  });
  return list.filter(c => c.rank <= CLAN_TOP);
}

function renderClanTop() {
  const tbody = document.getElementById('clanBody');
  const note = document.getElementById('clanNote');
  if (!tbody || !note) return;

  const list = clanStandings();
  tbody.innerHTML = list.map(c => {
    const total = c.wins + c.losses;
    const rate = total ? Math.round((c.wins / total) * 1000) / 10 : 0;
    return `<tr>
      <td class="rank-cell ${medalClass(c.rank)}">${c.rank}${c.tied ? '<span class="tie-tag">동률</span>' : ''}</td>
      <td class="clan-tag" style="font-size:15px;">${esc(c.clan)}${c.point > 0 ? medalIcon(c.rank) : ''}</td>
      <td>${c.members}명</td>
      <td>${c.point}</td>
      <td class="win-txt">${c.wins}</td>
      <td>${rate}%</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="log-empty">클랜에 소속된 선수가 없습니다.</td></tr>';

  const tied = list.some(c => c.tied);
  // 패수 칸은 뺐지만 등수를 가릴 때는 여전히 본다 — 같은 승수면 덜 진 쪽이 위다
  note.innerHTML = '소속 선수들의 포인트와 승수를 합산했습니다 · 포인트 합계가 높은 순 · 클랜이 없는 선수(<b>-</b>)는 제외'
    + (tied ? ' · <b style="color:var(--amber);">전적이 같은 클랜은 같은 등수로 함께 표시됩니다.</b>' : '');
}

function getChecked(listId) {
  return Array.from(document.querySelectorAll(`#${listId} input[type=checkbox]:checked`)).map(el => el.value);
}

/**
 * 그 밤에 출석 체크를 한 사람들 (소문자 아이디).
 * 서버가 내려준 명단을 그대로 쓴다 — 어느 날짜를 봐야 하는지는 서버가 정한다.
 */
function attendedSet() {
  return new Set(nightAttended.map(h => String(h).toLowerCase()));
}

/** 11월 규칙에서 점수를 못 받을 사람들 (고른 사람 중 출석 체크가 없는 쪽) */
function noScoreAmong(handles) {
  if (!attendRuleNow()) return [];
  const came = attendedSet();
  return handles.filter(h => !came.has(String(h).toLowerCase()));
}

/** "A · B 회원은 출석체크를 하지 않아 점수가 반영되지 않습니다" */
function noScoreText(list) {
  if (!list.length) return '';
  return `${list.join(' · ')} 회원은 출석체크를 하지 않았기에 점수 반영이 되지 않습니다.`;
}

function renderChecklists() {
  const winChecked = new Set(getChecked('winList'));
  const loseChecked = new Set(getChecked('loseList'));

  // 한 사람은 한쪽에만 들어갈 수 있다. 다른 쪽에 이미 들어가 있으면
  // 여기서는 누르지 못하게 막아, 눌러본 뒤에 거절당하는 일이 없게 한다.
  // 출석 체크를 안 한 사람은 골라도 점수가 들어가지 않는다. 고르기 전에
  // 알 수 있도록 이름 옆에 표를 달아둔다 — 막지는 않는다, 경기는 기록해야 하므로.
  const came = attendedSet();
  const absent = (h) => attendRuleNow() && !came.has(String(h).toLowerCase());
  const rowHtml = (p, side) => {
    const picked = { win: winChecked, lose: loseChecked };
    const checked = picked[side].has(p.handle);
    const disabled = !checked && Object.keys(picked)
      .some(k => k !== side && picked[k].has(p.handle));
    const off = absent(p.handle);
    return `<label class="check-item ${disabled ? 'disabled' : ''}${off ? ' noscore' : ''}"${off ? ' title="출석체크를 하지 않아 점수가 반영되지 않습니다"' : ''}>
      <input type="checkbox" value="${esc(p.handle)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} data-side="${side}">
      <span>${esc(p.handle)}</span> <span class="clan-mini">${esc(p.clan)}</span>${off ? '<span class="ns-tag">미출석</span>' : ''}
    </label>`;
  };

  const winList = document.getElementById('winList');
  const loseList = document.getElementById('loseList');
  if (!winList || !loseList) return;
  // 이번 달 포인트 높은 순. 자주 뛰는 사람이 위에 모여 체크가 빨라진다.
  // 순위도 점수도 적지 않는다 — 고르는 칸에 숫자가 있으면 누가 센지부터 따지게 된다.
  // (호스트 뽑기의 rlRanked() 와 같은 순서다)
  const byPoint = [...players].sort((a, b) =>
    (b.point - a.point) || (b.wins - a.wins)
    || a.handle.localeCompare(b.handle, 'en', { sensitivity: 'base' }));
  winList.innerHTML = byPoint.map(p => rowHtml(p, 'win')).join('');
  loseList.innerHTML = byPoint.map(p => rowHtml(p, 'lose')).join('');

  document.querySelectorAll('#winList input, #loseList input').forEach(el => {
    el.addEventListener('change', renderChecklists);
  });

  const nWin = getChecked('winList').length;
  const nLose = getChecked('loseList').length;
  showPickCount(nWin, nLose);

  const submit = document.getElementById('submitMatch');
  if (submit) submit.disabled = !(nWin >= MIN_SIDE && nLose >= MIN_SIDE);

  // 지울 게 있을 때만 켠다 — 빈 화면에서 눌러봐야 아무 일도 안 일어난다
  const reset = document.getElementById('resetPick');
  if (reset) reset.disabled = !(nWin || nLose);

  // 칸마다 붙은 지우기는 고른 사람이 있을 때만 나타난다
  const showClear = (id, n) => {
    const el = document.getElementById(id);
    if (el) el.hidden = !n;
  };
  showClear('winClear', nWin);
  showClear('loseClear', nLose);
}

/** 체크를 전부 푼다. 기록을 넣은 뒤에도, 잘못 골랐을 때도 같은 길을 쓴다. */
function clearPicks() {
  document.querySelectorAll('#winList input, #loseList input')
    .forEach(el => { el.checked = false; });
  renderChecklists();
}

/**
 * 한 칸만 지운다. 승리 팀을 잘못 골랐다고 패배 팀까지 다시 체크할 이유는 없다.
 * 한 명뿐이면 묻지 않는다 — 다시 누르는 데 한 번이면 되는 것을 붙잡지 않는다.
 */
function clearSide(which) {
  const label = { win: '승리 팀', lose: '패배 팀' }[which];
  const n = getChecked(which + 'List').length;
  if (!n) return;
  if (n >= 2 && !confirm(`${label}에 체크한 ${n}명을 지울까요?`)) return;

  document.querySelectorAll(`#${which}List input`).forEach(el => { el.checked = false; });
  renderChecklists();
  showToast(`${label} 체크를 지웠습니다`);
}

/**
 * 몇 명 체크했는지 보여준다.
 *
 * 8:8 을 넣을 때 체크박스를 눈으로 세는 일이 없도록, 팀 이름 옆에 인원을 적고
 * 확정 버튼 위에 대진을 크게 띄운다. 인원이 안 맞아도 막지는 않는다 —
 * 7:8 같은 경기도 기록해야 하기 때문이다. 다르다는 사실만 알려준다.
 */
function showPickCount(nWin, nLose) {
  const set = (id, n) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = n + '명';
    el.classList.toggle('on', n > 0);
  };
  set('winCount', nWin);
  set('loseCount', nLose);

  const sum = document.getElementById('pickSum');
  if (sum) {
    sum.innerHTML = `<span class="pw">${nWin}</span><span class="px">:</span><span class="pl">${nLose}</span>`;
    sum.classList.toggle('zero', nWin === 0 && nLose === 0);
  }

  const note = document.getElementById('pickNote');
  if (!note) return;
  let msg = '';
  if (nWin === 0 && nLose === 0) msg = '';
  else if (nWin === 0) msg = '승리 팀을 체크해주세요.';
  else if (nLose === 0) msg = '패배 팀을 체크해주세요.';
  else if (nWin < MIN_SIDE || nLose < MIN_SIDE) {
    msg = `${MIN_SIDE}:${MIN_SIDE} 경기부터 기록할 수 있습니다 · 각 팀에 ${MIN_SIDE}명 이상 골라주세요.`;
  } else if (nWin !== nLose) msg = '양 팀 인원이 다릅니다 · 7:8 같은 경기도 그대로 기록할 수 있습니다.';
  note.textContent = msg;

  // 고른 사람 중 출석 체크가 없는 사람을 따로 일러둔다.
  // 경기를 못 넣게 막지는 않는다 — 기록은 남고, 그 사람 점수만 빠진다.
  const warn = document.getElementById('pickNoScore');
  if (warn) {
    const miss = noScoreAmong([...getChecked('winList'), ...getChecked('loseList')]);
    warn.textContent = noScoreText(miss);
    warn.hidden = !miss.length;
  }
}

/**
 * 전체 기록은 최근 것부터 열 경기씩 끊어 보여준다. 마흔 경기가 한 화면에
 * 다 깔리면 방금 넣은 기록을 찾기가 어렵다.
 */
const HISTORY_PER_PAGE = 10;
let historyPage = 1;

/**
 * 쪽 번호 줄. 쪽이 많아지면 가운데만 남기고 양쪽 끝을 붙인다
 * (1 … 4 5 6 … 12 꼴). 줄이 길어져 버튼을 못 찾는 일이 없도록.
 */
function pageNumbers(cur, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  let a = Math.max(2, cur - 1);
  let b = Math.min(pages - 1, cur + 1);
  if (cur <= 3) { a = 2; b = 4; }
  if (cur >= pages - 2) { a = pages - 3; b = pages - 1; }
  const out = [1];
  if (a > 2) out.push('…');
  for (let i = a; i <= b; i++) out.push(i);
  if (b < pages - 1) out.push('…');
  out.push(pages);
  return out;
}

/** 표 아래 쪽 넘김 줄. 한 쪽뿐이면 아예 감춘다. */
function renderHistoryPager(total, pages, from, shown) {
  const box = document.getElementById('historyPager');
  if (!box) return;
  if (pages <= 1) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';

  const nums = pageNumbers(historyPage, pages).map(n =>
    n === '…'
      ? '<span class="pg-gap">…</span>'
      : `<button type="button" class="pg${n === historyPage ? ' on' : ''}" data-page="${n}"
           ${n === historyPage ? 'aria-current="page"' : ''}>${n}</button>`
  ).join('');

  // 안내는 왼쪽에 두고 버튼만 판 한가운데에 놓는다 (아래 grid 참고)
  box.innerHTML =
    `<span class="pager-info">전체 ${total}경기 중 ${from + 1}–${from + shown}번째</span>`
    + '<div class="pager-nav">'
    + `<button type="button" class="pg" data-page="${historyPage - 1}"
         ${historyPage === 1 ? 'disabled' : ''} aria-label="이전 쪽">‹</button>`
    + nums
    + `<button type="button" class="pg" data-page="${historyPage + 1}"
         ${historyPage === pages ? 'disabled' : ''} aria-label="다음 쪽">›</button>`
    + '</div>';
}

function initHistoryPager() {
  const box = document.getElementById('historyPager');
  if (!box) return;
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page]');
    if (!btn || btn.disabled) return;
    const n = Number(btn.dataset.page);
    if (!n || n === historyPage) return;
    historyPage = n;
    renderHistory();
    // 쪽을 넘기면 표 머리로 올려준다 — 아래에 서서 위가 바뀌면 알아채기 어렵다
    const wrap = document.getElementById('historyTableWrap');
    if (wrap) wrap.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

function renderHistory() {
  const tbody = document.querySelector('#historyTable tbody');
  const wrap = document.getElementById('historyTableWrap');
  const empty = document.getElementById('historyEmpty');
  if (!tbody || !wrap || !empty) return;

  const rows = viewMatches();
  if (!rows.length) {
    tbody.innerHTML = '';
    wrap.style.display = 'none';
    empty.style.display = 'block';
    const pager = document.getElementById('historyPager');
    if (pager) { pager.innerHTML = ''; pager.style.display = 'none'; }
    return;
  }
  wrap.style.display = '';
  empty.style.display = 'none';

  const all = [...rows].reverse();

  // 쪽을 잡아둔 채 새로고침이 돌 수 있다. 기록이 지워져 쪽이 줄면 끝 쪽으로 당긴다.
  const pages = Math.max(1, Math.ceil(all.length / HISTORY_PER_PAGE));
  historyPage = Math.min(Math.max(1, historyPage), pages);
  const from = (historyPage - 1) * HISTORY_PER_PAGE;
  const shown = all.slice(from, from + HISTORY_PER_PAGE);

  tbody.innerHTML = shown.map((m, j) => {
    // 번호는 이 쪽이 아니라 전체를 기준으로 매긴다 — "#39 경기"가 쪽마다
    // 달라지면 주고받는 말이 어긋난다
    const i = from + j;
    const winners = m.winners || [];
    const losers = m.losers || [];
    const d = new Date(m.ts);
    const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

    // 출석 체크가 없어 점수가 빠진 사람. 숫자는 이미 0 으로 들어가 있지만,
    // 왜 0 인지는 표가 없으면 알 수 없다.
    const miss = new Set(m.noScore || []);
    const nsTip = (h) => miss.has(h) ? ' title="출석체크를 하지 않아 점수가 반영되지 않았습니다"' : '';
    const winChips = winners.map(w =>
      `<span class="h-chip w who-id${miss.has(w.handle) ? ' h-noscore' : ''}" data-pcard="${esc(w.handle)}" role="button" tabindex="0"${nsTip(w.handle)}>${esc(w.handle)}<span class="h-gain">+${w.gained !== undefined ? w.gained : '-'}</span></span>`
    ).join('') || '<span class="h-chip l">-</span>';
    // 진 사람도 나온 값은 있다 (10월까지 +1). 11월부터는 0 이라 숫자가 0 으로 뜬다.
    const lg = lossGainAt(m.ts);
    const loseChips = losers.map(h =>
      `<span class="h-chip l who-id${miss.has(h) ? ' h-noscore' : ''}" data-pcard="${esc(h)}" role="button" tabindex="0"${nsTip(h)}>${esc(h)}<span class="h-gain">+${miss.has(h) ? 0 : lg}</span></span>`).join('')
      || '<span class="h-none">-</span>';
    // 늦은 참석자는 칸을 따로 갖는다. 패배 칸에 이어 붙였더니 진 사람과
    // 섞여 보였다 — 이 사람들은 지지 않았고, 이긴 것도 아니다.
    const late = m.late || [];
    const lateChips = late.map(h =>
      `<span class="h-chip x who-id" data-pcard="${esc(h)}" role="button" tabindex="0">${esc(h)}<span class="h-gain">+${LOSS_GAIN}</span></span>`).join('')
      || '<span class="h-none">-</span>';

    // 번호는 취소된 기록까지 세어 붙인다. 취소했다고 뒤 번호가 밀리면
    // "#12 경기"라고 주고받은 말이 어긋난다.
    const no = all.length - i;
    const voided = !!m.voidedAt;
    const canManage = canStaff() && isLiveView() && m.id != null;

    const cancelBtn = (canManage && !voided)
      ? `<div><button class="btn-mini btn-void" data-void="${m.id}" data-do="void">기록 취소</button></div>`
      : '';

    const main = `<tr class="${voided ? 'h-void' : ''}">
      <td class="h-no-cell h-inline" data-l="기록">#${no}</td>
      <td class="h-inline" data-l="일시"><div class="h-date">${date}</div><div class="h-time">${time}</div></td>
      <td class="h-size-cell h-inline" data-l="규모">${winners.length} : ${losers.length}</td>
      <td data-l="승리 · WIN">${winChips}</td>
      <td data-l="패배 · LOSE">${loseChips}</td>
      <td data-l="늦은 참석자">${lateChips}</td>
      <td class="h-by-cell" data-l="등록자">${esc(m.recordedBy || '-')}${cancelBtn}</td>
    </tr>`;

    if (!voided) return main;

    const restoreBtn = canManage
      ? `<button class="btn-mini" data-void="${m.id}" data-do="restore">되돌리기</button>`
      : '';
    return main + `<tr class="h-why">
      <td colspan="7">
        <div class="void-line">
          <span class="void-tag">취소됨</span>
          <span class="void-why">${esc(m.voidReason || '사유 없음')}</span>
          <span class="void-meta">${esc(m.voidedBy || '-')} · ${formatDateTime(m.voidedAt)}</span>
          ${restoreBtn}
        </div>
      </td>
    </tr>`;
  }).join('');

  renderHistoryPager(all.length, pages, from, shown.length);
  renderVoidLog(all);
}

/** 취소된 기록만 따로 모아 보여준다. 없으면 판 자체를 감춘다. */
function renderVoidLog(all) {
  const panel = document.getElementById('voidLogPanel');
  const tbody = document.querySelector('#voidLogTable tbody');
  if (!panel || !tbody) return;

  const rows = all
    .map((m, i) => ({ m, no: all.length - i }))
    .filter(x => x.m.voidedAt)
    .sort((a, b) => b.m.voidedAt - a.m.voidedAt);

  panel.style.display = rows.length ? '' : 'none';
  if (!rows.length) { tbody.innerHTML = ''; return; }

  tbody.innerHTML = rows.map(({ m, no }) => {
    const w = (m.winners || []).map(x => x.handle).join(', ') || '-';
    const l = (m.losers || []).join(', ') || '-';
    return `<tr>
      <td class="h-inline" data-l="취소일시">${formatDateTime(m.voidedAt)}</td>
      <td class="h-no-cell h-inline" data-l="기록">#${no}</td>
      <td data-l="경기"><span class="h-chip w">${esc(w)}</span><span class="h-chip l">${esc(l)}</span></td>
      <td data-l="사유">${esc(m.voidReason || '-')}</td>
      <td class="h-by-cell" data-l="처리자">${esc(m.voidedBy || '-')}</td>
    </tr>`;
  }).join('');
}

/* ---------- 기록 취소 ---------- */

/**
 * 취소는 지우는 것이 아니라 "없던 일로 세는 것"이다.
 * 기록은 취소선을 달고 그대로 남고, 점수만 그 경기가 없었던 것처럼 다시 계산된다.
 */
function showVoidModal(id) {
  const m = viewMatches().find(x => x.id === id);
  if (!m) { showToast('기록을 찾지 못했습니다.'); return; }
  const w = (m.winners || []).map(x => x.handle).join(', ');
  const l = (m.losers || []).join(', ');

  openModal(`
    <h3>이 기록을 취소할까요?</h3>
    <div class="foot-note" style="margin-top:0;">
      ${esc(formatDateTime(m.ts))} · 등록자 ${esc(m.recordedBy || '-')}<br>
      <b>승리</b> ${esc(w || '-')}<br>
      <b>패배</b> ${esc(l || '-')}
    </div>
    <div class="foot-note">이 경기가 없었던 것으로 보고 <b>전 회원의 점수를 다시 계산</b>합니다 ·
      기록은 지우지 않고 취소선으로 남습니다.</div>
    <label>취소 사유 (필수)</label>
    <input type="text" id="vdReason" maxlength="200" placeholder="예) 같은 경기를 두 번 등록">
    <div class="modal-error" id="vdErr"></div>
    <button class="btn" id="vdSubmit">취소 처리</button>`);

  const go = () => doVoid(id);
  document.getElementById('vdSubmit').addEventListener('click', go);
  const input = document.getElementById('vdReason');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  input.focus();
}

async function doVoid(id) {
  const err = document.getElementById('vdErr');
  const btn = document.getElementById('vdSubmit');
  const reason = document.getElementById('vdReason').value;
  err.textContent = '';
  if (!reason.trim()) { err.textContent = '취소 사유를 적어주세요.'; return; }
  btn.disabled = true;
  try {
    await apiPost('/api/match', { action: 'void', id, reason });
    closeModal();
    await refreshAll();
    showToast('기록을 취소했습니다. 점수를 다시 계산했습니다.');
  } catch (e) {
    err.textContent = e.message;
    btn.disabled = false;
  }
}

async function doRestore(id, btn) {
  if (!confirm('취소를 되돌릴까요? 이 경기를 다시 점수에 넣습니다.')) return;
  btn.disabled = true;
  try {
    await apiPost('/api/match', { action: 'restore', id });
    await refreshAll();
    showToast('취소를 되돌렸습니다.');
  } catch (e) {
    showToast(e.message);
    btn.disabled = false;
  }
}

/** 전체 기록 표의 취소 · 되돌리기 버튼 */
function initHistoryEvents() {
  const wrap = document.getElementById('historyTableWrap');
  if (!wrap) return;
  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-void]');
    if (!btn) return;
    const id = Number(btn.dataset.void);
    if (btn.dataset.do === 'restore') doRestore(id, btn);
    else showVoidModal(id);
  });
}

function renderPending() {
  const box = document.getElementById('pendingList');
  if (!box) return;
  if (!requests.length) { box.innerHTML = '<div class="log-empty">대기 중인 요청이 없습니다.</div>'; return; }
  box.innerHTML = requests.map(r => {
    const head = r.type === 'add'
      ? `<span class="pill pill-add">신규등록</span>ID: <b>${esc(r.newId)}</b> · CLAN: <b>${esc(r.newClan)}</b>`
      : `<span class="pill pill-remove">삭제요청</span>ID: <b>${esc(r.targetId)}</b>`;
    return `<div class="req-row">
      <div>${head}</div>
      <div class="log-meta">신청일시 : ${formatDateTime(r.requestedAt)}</div>
      <div class="req-actions">
        <button class="btn-mini btn-approve" data-id="${esc(r.id)}" data-action="approve">승인</button>
        <button class="btn-mini btn-reject" data-id="${esc(r.id)}" data-action="reject">거절</button>
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('button[data-action]').forEach(btn => {
    btn.addEventListener('click', () => handleRequestAction(btn));
  });
}

/**
 * 가입·삭제 요청을 승인하거나 거절한다.
 * 처리가 끝날 때까지 그 줄의 두 버튼을 함께 잠근다. 두 번 눌러도 한 번만 간다.
 */
async function handleRequestAction(btn) {
  const row = btn.closest('.req-row') || btn.parentElement;
  const buttons = row ? [...row.querySelectorAll('button')] : [btn];
  buttons.forEach(b => { b.disabled = true; });

  const { id, action } = btn.dataset;
  try {
    await apiPost('/api/request', { action, id });
    await refreshAll();
    showToast(action === 'approve' ? '요청을 승인했습니다.' : '요청을 거절했습니다.');
  } catch (e) {
    showToast(e.message);
    buttons.forEach(b => { b.disabled = false; });
  }
}

function renderAll() {
  renderStanding();
  renderTop5();
  renderClanTop();
  renderHallOfFame();
  renderChecklists();
  renderHistory();
  renderPending();
  renderAccounts();
  renderDefSlots();
  renderAcctLogs();
  renderTeamPanel();
  renderTournament();
  renderBoard();
  renderFiles();
  renderPhotos();
  renderAttendance();
  renderLauncher();
  renderMonthPickers();
}

/* ---------- 자료실 ---------- */

/* ---------- 사진첩 ---------- */

/** 가로 다섯 장 · 세로 네 줄 */
const PHOTOS_PER_PAGE = 20;
let photos = [];
let photoPage = 1;
let photoPicked = [];        // 올리기 전에 고른 사진들
let photoOpen = null;        // 지금 펼쳐 보고 있는 사진 id
let photoEdit = false;       // 그 사진의 제목·내용을 고쳐 쓰는 중인가
let photoMaxTitle = 80;
let photoMaxBody = 1000;

/** 올릴 때 줄이는 크기. 원본을 그대로 담으면 한 장에 몇 MB 가 된다. */
const PHOTO_MAX_SIDE = 1600;
const PHOTO_THUMB_SIDE = 480;

const FILES_PER_PAGE = 10;
let filePage = 1;
let fileKindFilter = '전체';
let fileEditId = null;      // null 이면 새로 올리는 중

/** 지금 화면에 걸린 조건으로 걸러낸 목록. 순서는 서버가 준 그대로 쓴다. */
function viewFiles() {
  if (fileKindFilter === '전체') return files;
  return files.filter(f => f.kind === fileKindFilter);
}

/** 구분 고르는 단추 줄 */
function renderFileKinds() {
  const box = document.getElementById('fileKinds');
  if (!box) return;
  const all = ['전체', ...fileKinds];
  box.innerHTML = all.map(k => {
    const n = k === '전체' ? files.length : files.filter(f => f.kind === k).length;
    return `<button type="button" class="fl-kind-btn${k === fileKindFilter ? ' on' : ''}"
              data-kind="${esc(k)}">${esc(k)}${n ? ` ${n}` : ''}</button>`;
  }).join('');
}

/** 1258291 → "1.2 MB". 올린 사람이 손으로 적지 않도록 브라우저가 잰 값을 쓴다. */
function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')) + ' ' + u[i];
}

/** 목록에 보일 용량. 잰 값이 있으면 그것을, 없으면 손으로 적은 글자를 쓴다. */
function fileSizeLabel(f) {
  return fmtBytes(f.bytes) || f.sizeText || '';
}

const CLIP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"'
  + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19'
  + 'a2 2 0 0 1-2.83-2.83l8.49-8.48"></path></svg>';

/**
 * 사진첩.
 *
 * 격자에는 작은 사진(thumb)만 부른다. 스무 장을 원본으로 부르면 한 쪽을
 * 여는 데 수십 MB 가 오간다. 큰 것은 눌렀을 때 새 창에서만 받는다.
 */
function renderPhotos() {
  const grid = document.getElementById('photoGrid');
  const empty = document.getElementById('photoEmpty');
  const count = document.getElementById('photoCount');
  if (!grid || !empty) return;

  const gate = document.getElementById('photoGate');
  const listView = document.getElementById('photoListView');
  const formView = document.getElementById('photoFormView');
  const viewView = document.getElementById('photoViewView');
  const locked = !isLoggedIn();
  // 올리는 중이거나 한 장을 펼쳐 보는 중이면 목록은 뒤로 물린다
  const busy = (formView && !formView.hidden) || (viewView && !viewView.hidden);
  if (gate) gate.style.display = locked ? 'block' : 'none';
  if (listView) listView.style.display = (locked || busy) ? 'none' : '';
  if (locked) {
    if (formView) formView.hidden = true;
    const vv = document.getElementById('photoViewView');
    if (vv) vv.hidden = true;
    grid.innerHTML = '';
    empty.style.display = 'none';
    const pg = document.getElementById('photoPager');
    if (pg) { pg.innerHTML = ''; pg.style.display = 'none'; }
    photoOpen = null;
    return;
  }

  // 펼쳐 둔 사진이 있으면 그쪽도 새로 받은 내용으로 다시 그린다
  if (photoOpen != null) renderPhotoView();

  if (count) count.textContent = photos.length ? `${photos.length}장` : '';

  if (!photos.length) {
    grid.innerHTML = '';
    empty.style.display = 'block';
    const pg = document.getElementById('photoPager');
    if (pg) { pg.innerHTML = ''; pg.style.display = 'none'; }
    return;
  }
  empty.style.display = 'none';

  // 사진이 지워져 쪽이 줄면 끝 쪽으로 당긴다
  const pages = Math.max(1, Math.ceil(photos.length / PHOTOS_PER_PAGE));
  photoPage = Math.min(Math.max(1, photoPage), pages);
  const from = (photoPage - 1) * PHOTOS_PER_PAGE;
  const shown = photos.slice(from, from + PHOTOS_PER_PAGE);

  grid.innerHTML = shown.map(p => {
    const when = new Date(p.createdAt);
    const day = `${when.getFullYear()}-${pad2(when.getMonth() + 1)}-${pad2(when.getDate())}`;
    return `<figure class="ph-cell">
      <a class="ph-a" href="#" data-photo="${p.id}" title="${esc(p.title || '(제목 없음)')}">
        <img class="ph-img" src="/api/post?photo=${p.id}&thumb=1" alt="${esc(p.title)}"
             loading="lazy">
      </a>
      <figcaption class="ph-note">${p.title ? esc(p.title) : '(제목 없음)'}</figcaption>
      <div class="ph-by">${esc(p.author)} · ${day}${
        p.comments && p.comments.length ? ` · 댓글 ${p.comments.length}` : ''}</div>
    </figure>`;
  }).join('');

  renderPager('photoPager', 'phpage', photos.length, pages, photoPage, from, shown.length, '장');
}

/* ---------- 사진 올리기 ---------- */

/** 사진 한 장을 캔버스에 다시 그려 줄인다. base64 로 돌려준다. */
function shrinkPhoto(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const cx = cv.getContext('2d');
      cx.drawImage(img, 0, 0, w, h);
      // 사진은 JPEG 가 가장 작다. 투명이 필요한 그림은 사진첩에 올릴 일이 없다.
      const dataUrl = cv.toDataURL('image/jpeg', quality);
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 읽지 못했습니다.')); };
    img.src = url;
  });
}

/** base64 한 덩어리가 실제 몇 바이트인가 */
function b64Bytes(b64) {
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
}

function renderPhotoPicked() {
  const box = document.getElementById('photoPicked');
  const save = document.getElementById('photoSave');
  if (!box) return;
  box.innerHTML = photoPicked.map((p, i) => `
    <div class="ph-pick">
      <img src="data:image/jpeg;base64,${p.thumb}" alt="">
      <div class="ph-fields">
        <input type="text" data-phtitle="${i}" maxlength="${photoMaxTitle}"
               placeholder="제목 (필수) — 예) 9월 정기전 3라운드" value="${esc(p.title)}">
        <textarea data-phbody="${i}" maxlength="${photoMaxBody}"
                  placeholder="내용 (선택)">${esc(p.body)}</textarea>
      </div>
      <span class="ph-size">${fmtBytes(p.bytes)}</span>
      <button type="button" data-phdrop="${i}" aria-label="빼기">&times;</button>
    </div>`).join('');
  // 제목이 하나라도 비어 있으면 올릴 수 없다
  const ready = photoPicked.length && photoPicked.every(p => p.title.trim());
  if (save) {
    save.disabled = !ready;
    save.textContent = photoPicked.length > 1 ? `${photoPicked.length}장 올리기` : '올리기';
  }
  const err = document.getElementById('photoErr');
  if (err && photoPicked.length && !ready) err.textContent = '사진마다 제목을 적어주세요.';
  else if (err && ready) err.textContent = '';
}

/** 고른 사진을 줄여서 들고 있는다. 올리기를 누를 때까지는 서버에 가지 않는다. */
async function takePhotos(list) {
  const err = document.getElementById('photoErr');
  if (err) err.textContent = '';
  const files = [...list].filter(f => /^image\//i.test(f.type));
  if (!files.length) {
    if (err) err.textContent = '사진 파일만 올릴 수 있습니다.';
    return;
  }
  const drop = document.getElementById('photoDrop');
  if (drop) drop.classList.add('busy');
  for (const f of files) {
    try {
      const [data, thumb] = await Promise.all([
        shrinkPhoto(f, PHOTO_MAX_SIDE, 0.82),
        shrinkPhoto(f, PHOTO_THUMB_SIDE, 0.75),
      ]);
      photoPicked.push({ name: f.name, data, thumb, bytes: b64Bytes(data), title: '', body: '' });
    } catch (e) {
      if (err) err.textContent = `${f.name}: ${e.message}`;
    }
  }
  if (drop) drop.classList.remove('busy');
  renderPhotoPicked();
}

function openPhotoForm() {
  photoPicked = [];
  const err = document.getElementById('photoErr');
  if (err) err.textContent = '';
  renderPhotoPicked();
  const l = document.getElementById('photoListView');
  const f = document.getElementById('photoFormView');
  if (l) l.style.display = 'none';
  if (f) f.hidden = false;
}

function closePhotoForm() {
  photoPicked = [];
  const l = document.getElementById('photoListView');
  const f = document.getElementById('photoFormView');
  if (f) f.hidden = true;
  if (l) l.style.display = '';
  renderPhotos();
}

async function savePhotos() {
  if (!photoPicked.length) return;
  const btn = document.getElementById('photoSave');
  const err = document.getElementById('photoErr');
  if (err) err.textContent = '';
  if (btn) btn.disabled = true;

  let done = 0;
  try {
    for (const p of photoPicked) {
      if (btn) btn.textContent = `올리는 중… ${done + 1}/${photoPicked.length}`;
      await apiPost('/api/post', {
        action: 'photoCreate',
        title: p.title, body: p.body, filename: p.name, mime: 'image/jpeg',
        data: p.data, thumb: p.thumb,
      });
      done += 1;
    }
    await loadPosts();
    photoPage = 1;          // 새로 올린 사진은 첫 쪽 맨 앞에 있다
    closePhotoForm();
    showToast(`사진 ${done}장을 올렸습니다.`);
  } catch (e) {
    // 여러 장 중 몇 장은 올라갔을 수 있다. 목록을 다시 받아 본 대로 보여준다.
    if (done) await loadPosts();
    renderPhotos();
    if (err) err.textContent = done
      ? `${done}장까지 올리고 멈췄습니다 · ${e.message}`
      : e.message;
    if (btn) { btn.disabled = false; btn.textContent = '올리기'; }
  }
}

/** 올린 사람과 관리자만 고치고 지울 수 있다. 서버도 같은 것을 다시 본다. */
function myPhoto(p) {
  return !!p && !!me && (String(p.author).toLowerCase() === me.handle.toLowerCase() || canStaff());
}

function openPhotoView(id) {
  photoOpen = Number(id);
  photoEdit = false;
  const l = document.getElementById('photoListView');
  const f = document.getElementById('photoFormView');
  const v = document.getElementById('photoViewView');
  if (l) l.style.display = 'none';
  if (f) f.hidden = true;
  if (v) v.hidden = false;
  renderPhotoView();
  if (v) v.scrollIntoView({ block: 'start' });
}

/** 사진첩을 첫 화면(목록)으로 되돌린다. 올리던 화면도, 보던 사진도 접는다. */
function showPhotoList() {
  photoOpen = null;
  photoEdit = false;
  photoPicked = [];
  photoPage = 1;
  const f = document.getElementById('photoFormView');
  const v = document.getElementById('photoViewView');
  const l = document.getElementById('photoListView');
  if (f) f.hidden = true;
  if (v) v.hidden = true;
  if (l) l.style.display = '';
  renderPhotoPicked();   // 고르다 만 사진이 숨은 화면에 남지 않게
  renderPhotos();
}

function closePhotoView() {
  photoOpen = null;
  photoEdit = false;
  const v = document.getElementById('photoViewView');
  if (v) v.hidden = true;
  const l = document.getElementById('photoListView');
  if (l) l.style.display = '';
  renderPhotos();
}

function renderPhotoView() {
  const box = document.getElementById('photoView');
  const head = document.getElementById('photoViewTitle');
  if (!box) return;

  const p = photos.find(x => x.id === photoOpen);
  // 보고 있는 사이에 지워졌으면 목록으로 되돌린다
  if (!p) { closePhotoView(); return; }

  const mine = myPhoto(p);
  const title = p.title ? esc(p.title) : '(제목 없음)';
  if (head) head.textContent = p.title || '(제목 없음)';

  const cmts = (p.comments || []).map(c => {
    const t = new Date(c.createdAt);
    const when = `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())} ` +
                 `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
    const canDrop = me && (String(c.author).toLowerCase() === me.handle.toLowerCase() || canStaff());
    return `<div class="pv-cmt">
      <span class="pv-cmt-who who-id" data-pcard="${esc(c.author)}" role="button" tabindex="0">${esc(c.author)}</span>
      <span class="pv-cmt-b">${esc(c.body)}</span>
      <span class="pv-cmt-t">${when}</span>
      ${canDrop ? `<button type="button" class="pv-cmt-x" data-phcdel="${c.id}" aria-label="댓글 지우기">✕</button>` : ''}
    </div>`;
  }).join('');

  const d = new Date(p.createdAt);
  const day = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  const head1 = photoEdit
    ? `<div class="pv-edit">
         <input type="text" id="phEditTitle" maxlength="${photoMaxTitle}"
                placeholder="제목 (필수)" value="${esc(p.title)}">
         <textarea id="phEditBody" maxlength="${photoMaxBody}"
                   placeholder="내용 (선택)">${esc(p.body)}</textarea>
         <div class="pv-edit-acts">
           <button type="button" class="btn-mini btn-approve" id="phEditSave">저장</button>
           <button type="button" class="btn-mini btn-edit" id="phEditCancel">취소</button>
         </div>
         <div class="modal-error" id="phEditErr"></div>
       </div>`
    : `<div class="pv-title">${title}</div>
       <div class="pv-meta">
         <span class="who-id" data-pcard="${esc(p.author)}" role="button" tabindex="0">${esc(p.author)}</span>
         <span>${day}</span>
         ${mine ? `<span class="pv-acts">
             <button type="button" class="btn-mini btn-edit" data-phedit="${p.id}">수정</button>
             <button type="button" class="btn-mini btn-reject" data-phdel="${p.id}">삭제</button>
           </span>` : ''}
       </div>`;

  box.innerHTML = `<div class="pv-wrap">
    <img class="pv-shot" src="/api/post?photo=${p.id}" alt="${title}" data-phbig="${p.id}">
    <div class="pv-head">${head1}</div>
    ${photoEdit ? '' : `<div class="pv-body">${
      p.body ? esc(p.body) : '<span class="pv-none">내용이 없습니다.</span>'}</div>`}

    <div class="pv-cmt-h">댓글 ${(p.comments || []).length}</div>
    <div class="pv-cmts">${cmts || '<div class="pv-none">첫 댓글을 남겨보세요.</div>'}</div>
    <div class="pv-write">
      <input type="text" id="phCmtInput" maxlength="300"
             placeholder="${me ? esc(me.handle) + ' 님으로 댓글을 남깁니다.' : '댓글'}">
      <button type="button" class="btn-mini btn-approve" id="phCmtSend">등록</button>
    </div>
    <div class="modal-error" id="phCmtErr"></div>
  </div>`;

  if (photoEdit) {
    const t = document.getElementById('phEditTitle');
    if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  }
}

/** 제목·내용 고쳐 쓰기 */
async function savePhotoText() {
  const p = photos.find(x => x.id === photoOpen);
  if (!p) return;
  const t = document.getElementById('phEditTitle');
  const b = document.getElementById('phEditBody');
  const err = document.getElementById('phEditErr');
  const btn = document.getElementById('phEditSave');
  const title = t ? t.value.trim() : '';
  if (!title) { if (err) err.textContent = '제목을 입력해주세요.'; if (t) t.focus(); return; }
  if (err) err.textContent = '';
  if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
  try {
    await apiPost('/api/post', {
      action: 'photoUpdate', id: p.id, title, body: b ? b.value.trim() : '',
    });
    photoEdit = false;
    await loadPosts();
    renderPhotos();
    showToast('사진 글을 고쳤습니다.');
  } catch (e) {
    if (err) err.textContent = e.message;
    if (btn) { btn.disabled = false; btn.textContent = '저장'; }
  }
}

async function sendPhotoComment() {
  const p = photos.find(x => x.id === photoOpen);
  if (!p) return;
  const input = document.getElementById('phCmtInput');
  const err = document.getElementById('phCmtErr');
  const btn = document.getElementById('phCmtSend');
  const text = input ? input.value.trim() : '';
  if (!text) { if (input) input.focus(); return; }
  if (err) err.textContent = '';
  if (btn) btn.disabled = true;
  try {
    await apiPost('/api/post', { action: 'photoComment', photoId: p.id, body: text });
    if (input) input.value = '';
    await loadPosts();
    renderPhotos();
    // 다시 그린 칸으로 자리를 옮겨준다 — 댓글을 잇달아 달 수 있게
    const next = document.getElementById('phCmtInput');
    if (next) next.focus();
  } catch (e) {
    if (err) err.textContent = e.message;
  }
  const b2 = document.getElementById('phCmtSend');
  if (b2) b2.disabled = false;
}

async function removePhotoComment(id) {
  if (!confirm('이 댓글을 지울까요?')) return;
  try {
    await apiPost('/api/post', { action: 'photoCommentRemove', id: Number(id) });
    await loadPosts();
    renderPhotos();
  } catch (e) { showToast(e.message); }
}

async function removePhoto(id) {
  if (!confirm('이 사진을 지울까요?')) return;
  try {
    await apiPost('/api/post', { action: 'photoRemove', id: Number(id) });
    if (photoOpen === Number(id)) { photoOpen = null; photoEdit = false; closePhotoView(); }
    await loadPosts();
    renderPhotos();
    showToast('사진을 지웠습니다.');
  } catch (e) { showToast(e.message); }
}

function initPhotoEvents() {
  const gateBtn = document.getElementById('photoLoginBtn');
  if (gateBtn) gateBtn.addEventListener('click', showLoginModal);

  const newBtn = document.getElementById('photoNewBtn');
  if (newBtn) newBtn.addEventListener('click', openPhotoForm);
  const back = document.getElementById('photoBack');
  if (back) back.addEventListener('click', closePhotoForm);

  const input = document.getElementById('photoInput');
  const pick = document.getElementById('photoPick');
  if (pick && input) pick.addEventListener('click', () => input.click());
  if (input) input.addEventListener('change', () => {
    takePhotos(input.files);
    input.value = '';   // 같은 사진을 다시 골라도 열리도록
  });

  const drop = document.getElementById('photoDrop');
  if (drop) {
    ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => {
      e.preventDefault(); drop.classList.add('on');
    }));
    ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => {
      e.preventDefault(); drop.classList.remove('on');
    }));
    drop.addEventListener('drop', e => {
      if (e.dataTransfer && e.dataTransfer.files) takePhotos(e.dataTransfer.files);
    });
  }

  const picked = document.getElementById('photoPicked');
  if (picked) {
    picked.addEventListener('click', e => {
      const b = e.target.closest('[data-phdrop]');
      if (!b) return;
      photoPicked.splice(Number(b.dataset.phdrop), 1);
      renderPhotoPicked();
    });
    picked.addEventListener('input', e => {
      const d = e.target.dataset || {};
      if (d.phtitle != null) {
        photoPicked[Number(d.phtitle)].title = e.target.value;
        // 제목이 채워지면 올리기 단추가 풀려야 한다. 칸을 다시 그리면
        // 쓰던 자리가 튀므로 단추만 손본다.
        const save = document.getElementById('photoSave');
        const err = document.getElementById('photoErr');
        const ready = photoPicked.length && photoPicked.every(p => p.title.trim());
        if (save) save.disabled = !ready;
        if (err) err.textContent = ready ? '' : '사진마다 제목을 적어주세요.';
      }
      if (d.phbody != null) photoPicked[Number(d.phbody)].body = e.target.value;
    });
  }

  const save = document.getElementById('photoSave');
  if (save) save.addEventListener('click', savePhotos);

  const grid = document.getElementById('photoGrid');
  if (grid) grid.addEventListener('click', e => {
    const a = e.target.closest('[data-photo]');
    if (a) { e.preventDefault(); openPhotoView(a.dataset.photo); }
  });

  const vback = document.getElementById('photoViewBack');
  if (vback) vback.addEventListener('click', closePhotoView);

  const view = document.getElementById('photoView');
  if (view) {
    view.addEventListener('click', e => {
      const big = e.target.closest('[data-phbig]');
      if (big) { window.open(`/api/post?photo=${big.dataset.phbig}`, 'r6photo' + big.dataset.phbig); return; }

      const ed = e.target.closest('[data-phedit]');
      if (ed) { photoEdit = true; renderPhotoView(); return; }

      const del = e.target.closest('[data-phdel]');
      if (del) { removePhoto(del.dataset.phdel); return; }

      const cdel = e.target.closest('[data-phcdel]');
      if (cdel) { removePhotoComment(cdel.dataset.phcdel); return; }

      if (e.target.closest('#phEditSave')) { savePhotoText(); return; }
      if (e.target.closest('#phEditCancel')) { photoEdit = false; renderPhotoView(); return; }
      if (e.target.closest('#phCmtSend')) { sendPhotoComment(); return; }
    });
    // 댓글은 엔터로도 올린다
    view.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.id === 'phCmtInput') { e.preventDefault(); sendPhotoComment(); }
    });
  }

  bindPager('photoPager', 'phpage', n => { photoPage = n; }, () => {
    renderPhotos();
    const top = document.getElementById('photoGrid');
    if (top) top.scrollIntoView({ block: 'start' });
  });
}

function renderFiles() {
  const tbody = document.querySelector('#fileTable tbody');
  const wrap = document.getElementById('fileTableWrap');
  const empty = document.getElementById('fileEmpty');
  if (!tbody || !wrap || !empty) return;

  // 로그인하지 않았으면 목록 대신 안내만 둔다. 서버도 자료를 보내지 않으므로
  // 여기서 가리는 것은 화면을 위한 것이지, 이것이 잠금 장치는 아니다.
  const gate = document.getElementById('fileGate');
  const listView = document.getElementById('fileListView');
  const formView = document.getElementById('fileFormView');
  const locked = !isLoggedIn();
  if (gate) gate.style.display = locked ? 'block' : 'none';
  if (listView) listView.style.display = locked ? 'none' : '';
  if (locked) {
    if (formView) formView.hidden = true;
    tbody.innerHTML = '';
    return;
  }

  renderFileKinds();
  renderFileForm();

  const rows = viewFiles();
  if (!rows.length) {
    tbody.innerHTML = '';
    wrap.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = files.length
      ? '이 구분에는 올라온 자료가 없습니다.'
      : '아직 올라온 자료가 없습니다.';
    const pager = document.getElementById('filePager');
    if (pager) { pager.innerHTML = ''; pager.style.display = 'none'; }
    return;
  }
  wrap.style.display = '';
  empty.style.display = 'none';

  // 지워져서 쪽이 줄면 서 있던 쪽을 끝 쪽으로 당긴다
  const pages = Math.max(1, Math.ceil(rows.length / FILES_PER_PAGE));
  filePage = Math.min(Math.max(1, filePage), pages);
  const from = (filePage - 1) * FILES_PER_PAGE;
  const shown = rows.slice(from, from + FILES_PER_PAGE);

  tbody.innerHTML = shown.map(f => {
    const mine = isLoggedIn() && me.handle.toLowerCase() === String(f.author).toLowerCase();
    const canManage = mine || canStaff();
    const d = new Date(f.createdAt);
    const when = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

    const kindCls = (f.kind === '설치') ? '' : ' k2';
    // 사이트에 담아둔 파일이면 사이트에서 바로 내려준다 (횟수는 서버가 센다)
    const get = f.hasBlob
      ? `<a class="fl-get" href="/api/post?download=${f.id}">다운로드</a>`
      : (f.url
        ? `<a class="fl-get" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer"
             data-hit="${f.id}">다운로드</a>`
        : '');
    const own = canManage
      ? `<div class="fl-own">
           <button class="btn-mini btn-edit" data-file-edit="${f.id}">수정</button>
           <button class="btn-mini btn-reject" data-file-del="${f.id}">삭제</button>
         </div>`
      : '';

    return `<tr class="${f.pinned ? 'fl-pinned' : ''}">
      <td class="fl-kind" data-l="구분"><span class="fl-chip${kindCls}">${esc(f.kind)}</span></td>
      <td class="fl-title" data-l="제목">
        ${f.pinned ? '<span class="fl-pin">중요</span>' : ''}<span class="fl-t">${esc(f.title)}</span>${get}
        ${f.note ? `<span class="fl-note">${esc(f.note)}</span>` : ''}
      </td>
      <td class="fl-clip" data-l="첨부">${(f.hasBlob || f.url)
        ? `<span title="${f.hasBlob ? '사이트에 담긴 파일' : '바깥 주소로 받는 파일'}"
             aria-label="첨부파일 있음">${CLIP_SVG}</span>`
        : '<span class="fl-none" aria-label="첨부파일 없음">-</span>'}</td>
      <td class="fl-size" data-l="용량">${fileSizeLabel(f)
        ? esc(fileSizeLabel(f)) : '<span class="fl-none">-</span>'}</td>
      <td class="fl-hit" data-l="다운로드">${f.downloads}</td>
      <td class="fl-by" data-l="올린이">${esc(f.author)}
        <span class="fl-note fl-when">${when}</span>${own}</td>
    </tr>`;
  }).join('');

  renderFilePager(rows.length, pages, from, shown.length);
}

/** 표 아래 쪽 넘김 줄. 기록 표와 같은 모양을 쓴다. */
function renderFilePager(total, pages, from, shown) {
  const box = document.getElementById('filePager');
  if (!box) return;
  if (pages <= 1) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';

  const nums = pageNumbers(filePage, pages).map(n =>
    n === '…'
      ? '<span class="pg-gap">…</span>'
      : `<button type="button" class="pg${n === filePage ? ' on' : ''}" data-fpage="${n}"
           ${n === filePage ? 'aria-current="page"' : ''}>${n}</button>`
  ).join('');

  box.innerHTML =
    `<span class="pager-info">전체 ${total}개 중 ${from + 1}–${from + shown}번째</span>`
    + '<div class="pager-nav">'
    + `<button type="button" class="pg" data-fpage="${filePage - 1}"
         ${filePage === 1 ? 'disabled' : ''} aria-label="이전 쪽">‹</button>`
    + nums
    + `<button type="button" class="pg" data-fpage="${filePage + 1}"
         ${filePage === pages ? 'disabled' : ''} aria-label="다음 쪽">›</button>`
    + '</div>';
}

/** 올리는 칸 — 로그인하지 않았으면 단추부터 감춘다 */
function renderFileForm() {
  const btn = document.getElementById('fileNewBtn');
  const sel = document.getElementById('fileKind');
  if (btn) btn.style.display = isLoggedIn() ? '' : 'none';
  if (sel && !sel.options.length) {
    sel.innerHTML = fileKinds.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  }
}

/** 목록 화면과 올리기 화면 중 하나만 보인다. */
function showFileView(which) {
  const list = document.getElementById('fileListView');
  const form = document.getElementById('fileFormView');
  if (!list || !form) return;
  list.hidden = which === 'form';
  form.hidden = which !== 'form';
}

function openFileForm(f) {
  const form = document.getElementById('fileForm');
  if (!form) return;
  fileEditId = f ? f.id : null;
  document.getElementById('fileKind').value = f ? f.kind : fileKinds[0];
  document.getElementById('fileTitle').value = f ? f.title : '';
  document.getElementById('fileUrl').value = f ? f.url : '';
  document.getElementById('fileNote').value = f ? f.note : '';
  document.getElementById('filePinned').checked = f ? f.pinned : false;
  document.getElementById('fileErr').textContent = '';
  document.getElementById('fileSave').textContent = f ? '수정' : '올리기';
  document.getElementById('fileMaxNote').textContent = fmtBytes(fileMaxUpload);
  document.getElementById('fileFormTitle').textContent = f ? '자료 수정' : '자료 올리기';

  // 고칠 때는 이미 담아둔 파일을 그대로 보여준다 — 다시 붙이지 않아도 된다
  filePicked = (f && (f.hasBlob || f.bytes))
    ? { name: f.filename || f.title, size: f.bytes || 0, mime: '', data: null, kept: true }
    : null;
  renderPicked();

  showFileView('form');
  document.getElementById('fileTitle').focus();
  // 목록 중간에서 눌렀으면 화면이 엉뚱한 데서 시작한다
  document.getElementById('tab-files').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function closeFileForm() {
  showFileView('list');
  fileEditId = null;
  filePicked = null;
  const pick = document.getElementById('filePick');
  if (pick) pick.value = '';
  renderPicked();
}

/** 붙여둔 파일 한 줄. 담을 수 있는 크기인지도 여기서 알려준다. */
function renderPicked() {
  const box = document.getElementById('filePicked');
  const hint = document.getElementById('fileUrlHint');
  if (!box) return;

  if (!filePicked) {
    box.hidden = true; box.innerHTML = '';
    if (hint) { hint.className = 'fl-hint'; hint.textContent = ''; }
    return;
  }
  const big = filePicked.size > fileMaxUpload;
  box.hidden = false;
  box.innerHTML =
    `<span class="nm">${esc(filePicked.name)}</span>`
    + `<span class="sz">${esc(fmtBytes(filePicked.size) || '크기 모름')}</span>`
    + (filePicked.kept
        ? '<span class="tag">사이트에 담김</span>'
        : `<span class="tag${big ? ' big' : ''}">${big ? '너무 큼 · 주소로' : '사이트에 담김'}</span>`)
    + '<button type="button" class="btn-mini btn-reject drop-x" id="filePickX">빼기</button>';

  if (hint) {
    if (big) {
      hint.className = 'fl-hint warn';
      hint.textContent = `이 파일은 ${fmtBytes(fileMaxUpload)} 보다 커서 사이트에 담을 수 없습니다 · `
        + '구글 드라이브 같은 곳에 올린 뒤 받는 주소를 적어주세요 (용량은 이미 적어뒀습니다).';
    } else {
      hint.className = 'fl-hint';
      hint.textContent = '사이트에 담기므로 받는 곳은 비워두셔도 됩니다.';
    }
  }
}

/**
 * 고른 파일을 받아 든다.
 * 담을 수 있는 크기면 내용까지 읽고, 크면 이름과 크기만 적어둔다 —
 * 크기를 재려고 올릴 필요는 없다.
 */
function takeFile(file) {
  if (!file) return;
  filePicked = { name: file.name, size: file.size, mime: file.type || '', data: null };

  const title = document.getElementById('fileTitle');
  if (title && !title.value.trim()) title.value = file.name;

  if (file.size > fileMaxUpload) { renderPicked(); return; }

  const rd = new FileReader();
  rd.onload = () => {
    const s = String(rd.result || '');
    filePicked.data = s.slice(s.indexOf(',') + 1);   // data:...;base64, 뒤만
    renderPicked();
  };
  rd.onerror = () => {
    document.getElementById('fileErr').textContent = '파일을 읽지 못했습니다.';
    filePicked = null;
    renderPicked();
  };
  rd.readAsDataURL(file);
  renderPicked();
}

async function saveFile() {
  const err = document.getElementById('fileErr');
  const payload = {
    action: fileEditId ? 'fileUpdate' : 'fileCreate',
    id: fileEditId,
    kind: document.getElementById('fileKind').value,
    title: document.getElementById('fileTitle').value.trim(),
    url: document.getElementById('fileUrl').value.trim(),
    note: document.getElementById('fileNote').value.trim(),
    pinned: document.getElementById('filePinned').checked,
  };
  if (filePicked) {
    payload.filename = filePicked.name;
    payload.bytes = filePicked.size;
    if (filePicked.data) { payload.mime = filePicked.mime; payload.data = filePicked.data; }
  } else {
    payload.dropBlob = true;   // 붙였던 파일을 뺐다면 담아둔 것도 지운다
  }

  if (!payload.title) { err.textContent = '제목을 입력해주세요.'; return; }
  // 담지도 않고 받을 곳도 없으면 아무도 받아갈 수 없다
  const stored = !!(filePicked && (filePicked.data || filePicked.kept));
  if (!stored && !payload.url) {
    err.textContent = '파일을 붙이거나, 받는 곳 주소를 적어주세요.';
    return;
  }

  const btn = document.getElementById('fileSave');
  const was = btn.textContent;
  btn.disabled = true;
  if (payload.data) btn.textContent = '올리는 중…';
  try {
    await apiPost('/api/post', payload);
    await loadFiles();
    closeFileForm();
    // 중요글은 맨 앞에 서므로, 올린 글이 보이도록 첫 쪽으로 돌아간다
    filePage = 1;
    renderFiles();
    showToast(payload.action === 'fileCreate' ? '자료를 올렸습니다.' : '자료를 고쳤습니다.');
  } catch (e) {
    err.textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = was;
  }
}

async function removeFile(id) {
  const f = files.find(x => x.id === id);
  if (!f) return;
  const what = f.hasBlob
    ? '사이트에 담긴 파일이 함께 지워집니다. 되돌릴 수 없습니다.'
    : '받는 곳 주소만 지워지고, 원본 파일은 그대로 남습니다.';
  if (!confirm(`'${f.title}' 을(를) 지울까요?\n\n${what}`)) return;
  try {
    await apiPost('/api/post', { action: 'fileRemove', id });
    await loadFiles();
    renderFiles();
    showToast('자료를 지웠습니다.');
  } catch (e) { showToast(e.message); }
}

/** 받아간 횟수. 새 창은 이미 열렸으므로 세는 일이 실패해도 조용히 넘어간다. */
async function hitFile(id) {
  const f = files.find(x => x.id === id);
  if (f) { f.downloads += 1; renderFiles(); }   // 눌렀으니 바로 올려 보여준다
  try { await apiPost('/api/post', { action: 'fileHit', id }); }
  catch { /* 숫자 하나 때문에 화면을 막지 않는다 */ }
}

function initFileEvents() {
  const gateBtn = document.getElementById('fileLoginBtn');
  if (gateBtn) gateBtn.addEventListener('click', showLoginModal);

  const panel = document.getElementById('tab-files');
  if (!panel) return;

  const kinds = document.getElementById('fileKinds');
  if (kinds) kinds.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-kind]');
    if (!btn) return;
    fileKindFilter = btn.dataset.kind;
    filePage = 1;
    renderFiles();
  });

  const newBtn = document.getElementById('fileNewBtn');
  if (newBtn) newBtn.addEventListener('click', () => openFileForm(null));

  const back = document.getElementById('fileBack');
  if (back) back.addEventListener('click', closeFileForm);

  const cancel = document.getElementById('fileCancel');
  if (cancel) cancel.addEventListener('click', closeFileForm);

  const drop = document.getElementById('fileDrop');
  const pick = document.getElementById('filePick');
  if (drop && pick) {
    drop.addEventListener('click', () => pick.click());
    drop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); }
    });
    pick.addEventListener('change', () => takeFile(pick.files && pick.files[0]));

    // 끌어다 놓기. 판 위에서 놓지 않으면 브라우저가 그 파일을 열어버리므로 다 막는다.
    for (const type of ['dragenter', 'dragover']) {
      drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
    }
    for (const type of ['dragleave', 'dragend']) {
      drop.addEventListener(type, () => drop.classList.remove('over'));
    }
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      takeFile(f);
    });
  }
  const picked = document.getElementById('filePicked');
  if (picked) picked.addEventListener('click', (e) => {
    if (!e.target.closest('#filePickX')) return;
    filePicked = null;
    if (pick) pick.value = '';
    renderPicked();
  });

  const form = document.getElementById('fileForm');
  if (form) form.addEventListener('submit', (e) => { e.preventDefault(); saveFile(); });

  const tbody = document.querySelector('#fileTable tbody');
  if (tbody) tbody.addEventListener('click', (e) => {
    const get = e.target.closest('[data-hit]');
    if (get) { hitFile(Number(get.dataset.hit)); return; }   // 링크는 그대로 열리게 둔다
    const ed = e.target.closest('[data-file-edit]');
    if (ed) { openFileForm(files.find(x => x.id === Number(ed.dataset.fileEdit))); return; }
    const del = e.target.closest('[data-file-del]');
    if (del) removeFile(Number(del.dataset.fileDel));
  });

  const pager = document.getElementById('filePager');
  if (pager) pager.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fpage]');
    if (!btn || btn.disabled) return;
    const n = Number(btn.dataset.fpage);
    if (!n || n === filePage) return;
    filePage = n;
    renderFiles();
    const wrap = document.getElementById('fileTableWrap');
    if (wrap) wrap.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}


/* ---------- 접속 예상 시간 ---------- */

/**
 * 지금이 속한 "하루". 11월부터는 0시, 그전에는 07:00 에 넘어간다.
 *
 * 몇 시에 넘어가는지는 **서버가 알려준 값**(attendResetHour)을 쓴다.
 * 여기서 숫자를 따로 들고 있으면 규칙이 바뀌는 날 둘이 어긋난다.
 * 서버와 계산이 같아야 하므로 보는 사람의 시간대와 무관하게 KST 로 센다.
 */
function playDay(ms = Date.now()) {
  const d = new Date(ms + 9 * 3600000 - attendResetHour * 3600000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * 새 규칙이 시작되는 시각 — 2026년 11월 1일 0시 (한국 시각).
 * api/_lib.js 의 RULE_V2_AT 와 같은 값이어야 한다.
 *
 * 화면에서는 '어느 칸을 보여줄지'에만 쓴다. 점수와 출석을 실제로 판단하는
 * 것은 언제나 서버다 — 보는 사람의 시계가 틀려도 결과는 달라지지 않는다.
 */
const RULE_V2_AT = Date.parse('2026-11-01T00:00:00+09:00');

/**
 * 출석 규칙이 시작되는 시각 — **11월 2일 0시**. 점수보다 하루 늦다.
 * api/_lib.js 의 ATTEND_RULE_AT 와 같아야 한다.
 *
 * 10월 31일 밤 경기가 자정을 넘기면 11월 기록이 되는데, 출석까지 같이 켜면
 * 규칙이 알려지기도 전 밤에 체크를 안 했다고 점수가 빠진다. 그 하룻밤을
 * 비워두려고 하루 미뤘다.
 */
const ATTEND_RULE_AT = Date.parse('2026-11-02T00:00:00+09:00');

/** 그 **시각**이 새 점수 규칙에 드는가. 지난 경기를 보여줄 때 쓴다. */
function ruleV2(ms) { return ms >= RULE_V2_AT; }

/** 서버가 알려준 "지금". 받기 전에는 null. */
let serverRuleV2 = null;
let serverAttendRule = null;

/**
 * **지금**이 새 점수 규칙인가 (순위표에서 어느 칸을 보여줄지).
 *
 * 보는 사람의 시계가 아니라 서버의 대답을 먼저 믿는다. 시계가 하루쯤 어긋난
 * 컴퓨터가 드물지 않고, 그러면 혼자만 다른 순위표를 보게 된다.
 * 서버 대답을 아직 못 받았을 때만 제 시계로 어림한다.
 */
function ruleNow() { return serverRuleV2 == null ? ruleV2(Date.now()) : serverRuleV2; }

/** **지금** 출석 규칙이 도는가 (리폿의 미출석 표시). 역시 서버 말을 따른다. */
function attendRuleNow() {
  return serverAttendRule == null ? Date.now() >= ATTEND_RULE_AT : serverAttendRule;
}

/** 지금의 한국 시각 '시' (0~23). 보는 사람의 시간대와 무관하다. */
function kstHourNow(ms = Date.now()) {
  return new Date(ms + 9 * 3600000).getUTCHours();
}

/** handle -> Set(시간대) */
function scheduleMap() {
  const map = new Map();
  for (const r of playSchedule) {
    if (!map.has(r.handle)) map.set(r.handle, new Set());
    map.get(r.handle).add(r.slot);
  }
  return map;
}

/**
 * 시간대 대신 고르는 두 가지. api/attendance.js 의 값과 같아야 한다.
 * 시간대와 겹치지 않는 숫자를 자리로 쓴다.
 */
const SLOT_UNSURE = 0;
const SLOT_ABSENT = -1;
function isSpecialSlot(s) { return s === SLOT_UNSURE || s === SLOT_ABSENT; }
function slotLabel(s) {
  if (s === SLOT_UNSURE) return '미정';
  if (s === SLOT_ABSENT) return '불참';
  return `${s}시대`;
}
function slotChipLabel(s) {
  if (s === SLOT_UNSURE) return '미정';
  if (s === SLOT_ABSENT) return '불참';
  return String(s);
}

/* ---------- 투표 현황 (월별) ---------- */

let voteStats = null;      // { month, months, days, stats }
let voteMonth = '';        // 고른 달. 비어 있으면 이번 달

/** 이 달에 누가 며칠 투표했는지 받아온다. */
async function loadVoteStats(month) {
  try {
    voteStats = await apiPost('/api/attendance', { action: 'voteStats', month: month || voteMonth });
    // 시즌 달 고르기와 같은 목록이 아니다 — renderMonthPickers 가 건드리지 않도록
    // 클래스를 나눠 두었다 (.vote-month).
    voteMonth = voteStats.month;
  } catch { voteStats = null; }
}

/**
 * 출석 달력 히트맵 — 그 달에 날마다 몇 명이 투표했나.
 *
 * 사람별 합계 표로는 '어느 날 많이 모였나'를 알 수 없다. 깃허브 잔디처럼
 * 날을 네모로 깔면 **빈 날과 붐빈 날이 한눈에** 보인다.
 *
 * 색은 그 달 최다 인원을 기준으로 다섯 칸으로 나눈다 — 절대값으로 자르면
 * 사람이 적은 달은 통째로 옅고, 많은 달은 통째로 진해져 비교가 안 된다.
 */
function renderVoteHeat() {
  const box = document.getElementById('voteHeat');
  const grid = document.getElementById('voteHeatGrid');
  if (!box || !grid) return;
  const month = voteStats && voteStats.month;
  const rows = (voteStats && voteStats.byDay) || [];
  box.hidden = !month || !rows.length;
  if (box.hidden) { grid.innerHTML = ''; return; }

  const by = new Map(rows.map(r => [r.day, r.n]));
  const max = Math.max(...rows.map(r => r.n), 1);
  const [yy, mm] = month.split('-').map(Number);
  const last = new Date(yy, mm, 0).getDate();
  const lead = new Date(yy, mm - 1, 1).getDay();   // 그 달 1일의 요일
  const today = playDay();

  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="vheat-d pad"></div>');
  for (let d = 1; d <= last; d++) {
    const day = `${month}-${String(d).padStart(2, '0')}`;
    const n = by.get(day) || 0;
    const lv = n === 0 ? 0 : Math.min(4, Math.ceil(n / max * 4));
    cells.push(`<div class="vheat-d h${lv}${day === today ? ' today' : ''}"
      title="${day} · ${n}명 투표">${d}</div>`);
  }
  grid.innerHTML = cells.join('');
}

function renderVoteStats() {
  const tbody = document.querySelector('#voteTable tbody');
  const empty = document.getElementById('voteEmpty');
  const note = document.getElementById('voteNote');
  const sel = document.getElementById('voteMonth');
  if (!tbody || !empty || !note) return;

  if (!voteStats) { tbody.innerHTML = ''; empty.style.display = 'block'; note.textContent = '';
    renderVoteHeat(); return; }

  renderVoteHeat();
  const { days, stats, months, month } = voteStats;
  if (sel) {
    sel.innerHTML = (months || []).map(m => {
      const [y, mm] = m.split('-');
      return `<option value="${esc(m)}"${m === month ? ' selected' : ''}>${y}년 ${Number(mm)}월</option>`;
    }).join('');
  }

  note.innerHTML = days
    ? `이 달에 누구라도 투표한 날은 <b>${days}일</b>입니다 · 그 ${days}일 가운데 며칠을 투표했는지 셉니다 ·
       <b>미정 · 불참도 투표한 것</b>으로 봅니다.`
    : '이 달에는 아직 아무도 투표하지 않았습니다.';

  if (!days || !stats.length) {
    tbody.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  // 많이 한 사람부터. 같으면 아이디 순.
  const rows = stats.slice().sort((a, b) => b.voted - a.voted || a.handle.localeCompare(b.handle));

  tbody.innerHTML = rows.map((r, i) => {
    const miss = days - r.voted;
    const pct = Math.round((r.voted / days) * 100);
    const cls = pct >= 70 ? '' : (pct >= 40 ? ' mid' : ' low');
    return `<tr class="${r.voted ? '' : 'v-zero'}">
      <td class="v-rank">${i + 1}</td>
      <td><span class="v-id who-id" data-pcard="${esc(r.handle)}" role="button" tabindex="0">${esc(r.handle)}</span></td>
      <td class="v-n">${r.voted}일</td>
      <td class="v-n"><span class="v-miss${miss === days ? ' bad' : ''}">${miss}일</span></td>
      <td class="v-rate"><div class="v-bar">
        <div class="v-bar-track"><div class="v-bar-fill${cls}" style="width:${pct}%"></div></div>
        <span class="v-pct">${pct}%</span>
      </div></td>
    </tr>`;
  }).join('');
}

function initVoteStats() {
  const sel = document.getElementById('voteMonth');
  if (!sel) return;
  sel.addEventListener('change', async () => {
    voteMonth = sel.value;
    await loadVoteStats(voteMonth);
    renderVoteStats();
  });
}

/** 시간대별로 누가 오는지 */
function renderSlotSummary() {
  const el = document.getElementById('slotSummary');
  if (!el) return;
  if (!playSlots.length) { el.innerHTML = ''; return; }

  // 명단에 있는 회원만 센다. 탈퇴한 아이디가 남아 보이지 않게.
  const roster = new Set(players.map(p => p.handle));
  const bySlot = new Map(playSlots.map(s => [s, []]));
  for (const r of playSchedule) {
    if (roster.has(r.handle) && bySlot.has(r.slot)) bySlot.get(r.slot).push(r.handle);
  }

  // 아무 칸도 고르지 않은 사람. 미정·불참은 대답한 것이므로 여기 넣지 않는다.
  const voted = new Set(playSchedule.map(r => r.handle));
  const idle = players.filter(p => !voted.has(p.handle))
    .sort((a, b) => a.handle.localeCompare(b.handle));

  el.innerHTML = playSlots.map(slot => {
    const names = bySlot.get(slot).sort((a, b) => a.localeCompare(b));
    // 미정·불참은 시간대 두 칸을 합친 너비로 둔다. 시간대가 아니므로
    // 같은 크기로 나란히 두면 시간처럼 읽힌다.
    const wide = isSpecialSlot(slot) ? ' wide' : '';
    const kind = slot === SLOT_ABSENT ? ' absent' : (slot === SLOT_UNSURE ? ' unsure' : '');
    return `<div class="slot-col${names.length ? ' busy' : ''}${wide}${kind}">
      <div class="slot-col-h">
        <span class="slot-col-t">${slotLabel(slot)}</span>
        <span class="slot-col-n">${names.length}명</span>
      </div>
      <div class="slot-names">${names.length
        ? names.map(h => `<span class="slot-name who-id" data-pcard="${esc(h)}" role="button" tabindex="0">${esc(h)}</span>`).join('')
        : '<span class="slot-none">아직 없음</span>'}</div>
    </div>`;
  }).join('')
  // 미정·불참 두 칸을 합친 너비로 맨 아래에 붙인다
  + `<div class="slot-col novote">
      <div class="slot-col-h">
        <span class="slot-col-t">미투표자 현황</span>
        <span class="slot-col-n">${idle.length}명</span>
      </div>
      ${idle.length
        ? `<div class="novote-grid">${idle.map(p =>
            `<div class="nv-row"><span class="nv-id who-id" data-pcard="${esc(p.handle)}" role="button" tabindex="0">${esc(p.handle)}</span>`
            + `<span class="nv-clan">${esc(p.clan && p.clan !== '-' ? p.clan : '')}</span></div>`
          ).join('')}</div>`
        : '<span class="slot-none">모두 투표했습니다.</span>'}
    </div>`;
}

/** 로그인한 계정의 시간대를 체크하는 줄 */
function renderSlotMine() {
  const el = document.getElementById('slotMine');
  if (!el) return;

  if (!isLoggedIn()) {
    el.innerHTML = `<span class="mine-k">내 시간대</span>
      <span class="mine-right">
        <span class="mine-none">로그인하면 참여 가능한 시간대를 체크할 수 있습니다.</span>
        <button type="button" class="auth-btn" data-slot-login>로그인</button>
      </span>`;
    return;
  }
  const on = scheduleMap().get(me.handle) || new Set();
  // 18시가 지나면 칸을 잠근다. 고른 것은 그대로 보이되 누를 수는 없다 —
  // 경기가 끝난 뒤 점수를 받으러 체크하는 길을 막는 것이 이 규칙의 뜻이다.
  const shut = !attendOpen;
  el.innerHTML = `<span class="mine-k">내 시간대</span>
    <span class="mine-id">${esc(me.handle)}</span>
    <span class="mine-right">${shut ? `<span class="slot-shut">오늘 출석 체크는 마감되었습니다 (0시~${attendCloseHour}시)</span>` : ''}<span class="slot-chips">${playSlots.map(slot =>
      `<button type="button" class="slot-chip${on.has(slot) ? ' on' : ''}${isSpecialSlot(slot) ? ' wide' : ''}"
        data-slot="${slot}" aria-pressed="${on.has(slot)}"${shut ? ' disabled' : ''}>${slotChipLabel(slot)}</button>`).join('')}</span></span>`;
}

function renderSchedule() {
  const el = document.getElementById('slotDay');
  if (el) {
    const d = playToday || playDay();
    const today = playDay();
    el.innerHTML = d === today
      ? `${esc(d)} 기준`
      : `${esc(d)} 기준 <b>· 날짜가 바뀌었습니다. 새로고침하세요.</b>`;
  }
  renderSlotSummary();
  renderSlotMine();
}

/** 칩 하나를 눌러 내 그 시간대를 켜고 끈다 (대상은 언제나 로그인한 계정) */
async function toggleSlot(slot) {
  if (!isLoggedIn()) return;
  if (!attendOpen) {
    showToast(`출석 체크는 0시부터 ${attendCloseHour}시까지입니다 · 오늘은 마감되었습니다.`);
    return;
  }
  const handle = me.handle;
  const on = new Set(scheduleMap().get(handle) || []);

  // 한 사람은 한 칸만 고른다. 다른 칸을 누르면 먼저 것이 풀리고,
  // 켜진 칸을 다시 누르면 아무것도 안 고른 상태(미투표)로 돌아간다.
  const next = on.has(slot) ? [] : [slot];

  // 먼저 화면에 반영하고, 실패하면 되돌린다
  const before = playSchedule;
  playSchedule = playSchedule.filter(r => r.handle !== handle)
    .concat(next.map(s => ({ handle, slot: s })));
  renderSchedule();

  try {
    // 누구의 시간대인지는 서버가 세션을 보고 정한다
    await apiPost('/api/attendance', { action: 'schedule', slots: next });
  } catch (e) {
    playSchedule = before;
    renderSchedule();
    showToast(e.message);
  }
}

function initScheduleEvents() {
  const el = document.getElementById('slotMine');
  if (el) el.addEventListener('click', (e) => {
    if (e.target.closest('[data-slot-login]')) { showLoginModal(); return; }
    const btn = e.target.closest('[data-slot]');
    if (btn) toggleSlot(Number(btn.dataset.slot));
  });

  // 페이지를 켜둔 채 날짜가 바뀌거나 18시를 넘기면 알아채고 다시 받아온다
  const panel = document.getElementById('tab-attendance');
  if (!panel) return;
  setInterval(async () => {
    if (!panel.classList.contains('active') || !pageVisible()) return;
    const dayChanged = playToday && playToday !== playDay();
    const shutNow = attendRuleNow() && kstHourNow() >= attendCloseHour;
    if (dayChanged || shutNow !== !attendOpen) {
      await loadAttendance();
      renderAttendance();
    }
  }, 60000);
}

function renderAttendance() {
  renderSchedule();
}

/* ---------- 월 선택(달력) ---------- */

/**
 * 고를 수 있는 달 목록. 첫 시즌은 8월 27일에 시작하지만 9월에 끝나므로
 * "2026년 9월" 하나로만 보여준다. (8월 기록은 9월에 합산되어 있다)
 */
function monthOptions() {
  const list = seasons.length
    ? [...seasons]
    : (season ? [season] : []);
  list.sort((a, b) => b.startsAt - a.startsAt);
  return list.map(s => {
    const d = new Date(s.endsAt - 1 + 9 * 60 * 60 * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const live = season && s.id === season.id;
    return { id: s.id, text: `${y}년 ${m}월` + (live ? ' (진행 중)' : '') };
  });
}

function renderMonthPickers() {
  const opts = monthOptions();
  const selected = viewSeasonId || (season ? season.id : (opts[0] ? opts[0].id : ''));
  const html = opts.map(o =>
    `<option value="${esc(o.id)}"${o.id === selected ? ' selected' : ''}>${esc(o.text)}</option>`
  ).join('');

  document.querySelectorAll('.month-select').forEach(sel => {
    sel.innerHTML = html || '<option value="">기록 없음</option>';
    sel.value = selected;
    sel.disabled = opts.length <= 1;
  });

  const cur = viewSeason();
  const badge = isLiveView() ? '' : (cur ? `지난 기록 · ${esc(cur.label)}` : '지난 기록');
  document.querySelectorAll('.month-past').forEach(el => { el.innerHTML = badge; });
}

/** 달을 바꾸면 1~4페이지가 모두 그 달 기준으로 다시 그려진다 */
async function selectMonth(id) {
  if (!id || id === viewSeasonId) return;
  viewSeasonId = id;
  if (!isLiveView()) {
    try { await loadSeasonDetail(id); }
    catch (e) { showToast(e.message); viewSeasonId = null; }
  }
  renderMonthPickers();
  renderStanding();
  renderTop5();
  renderClanTop();
  renderHallOfFame();
  // 다른 달을 골랐는데 7쪽에 서 있으면 빈 화면을 본다
  historyPage = 1;
  renderHistory();
}

function initMonthPickers() {
  document.querySelectorAll('.month-select').forEach(sel => {
    sel.addEventListener('change', () => selectMonth(sel.value));
  });
}

/* ---------- 대회 (TOURNAMENT) ---------- */

/** 예선 순위: 승 많은 순 → 패 적은 순 → 팀 순 */
function groupStandings() {
  const rows = TOURNAMENT_TEAMS.map(t => ({ ...t, played: 0, wins: 0, losses: 0 }));
  const byId = Object.fromEntries(rows.map(r => [r.id, r]));

  for (const m of tOf(1)) {
    if (m.stage !== 'group') continue;
    const a = byId[m.teamA];
    const b = byId[m.teamB];
    if (!a || !b) continue;
    a.played++; b.played++;
    if (m.winner === m.teamA) { a.wins++; b.losses++; }
    else                      { b.wins++; a.losses++; }
  }

  rows.sort((x, y) => y.wins - x.wins || x.losses - y.losses || x.id.localeCompare(y.id));

  // 전적이 같으면 같은 순위를 준다. 순위를 임의로 갈라놓으면
  // 아직 정해지지 않은 순서가 정해진 것처럼 보이기 때문이다.
  let rank = 0;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    if (prev && prev.wins === r.wins && prev.losses === r.losses) r.rank = prev.rank;
    else r.rank = ++rank;
    if (prev && prev.rank === r.rank) { prev.tied = true; r.tied = true; }
    rank = Math.max(rank, i + 1);
  });
  return rows;
}

function renderTeamCards() {
  const el = document.getElementById('teamCards');
  if (!el) return;
  const teams = TOURNAMENT_TEAMS.map(t => `
    <div class="team-card">
      <div class="tc-name">${esc(t.label)}</div>
      <div class="tc-list">${t.members.map(h => `<div>${esc(h)}</div>`).join('')}</div>
    </div>`).join('');
  el.innerHTML = teams + `
    <div class="team-card is-merc">
      <div class="tc-name">용병</div>
      <div class="tc-list">${MERCENARIES.map(h => `<div>${esc(h)}</div>`).join('')}</div>
      <div class="tc-reserve">그 외 상황 봐서</div>
    </div>`;
}

/** 본선 조편성. 용병 칸은 예선에만 둔다 — 본선은 명단이 정해져 있다. */
function renderFinalTeamCards() {
  const el = document.getElementById('teamCardsFinal');
  if (!el) return;
  el.innerHTML = TOURNAMENT_TEAMS_FINAL.map(t => `
    <div class="team-card">
      <div class="tc-name">${esc(t.label)}</div>
      <div class="tc-list">${t.members.map(h => `<div>${esc(h)}</div>`).join('')}</div>
      ${t.reserve ? `<div class="tc-reserve">예비 · ${esc(t.reserve)}</div>` : ''}
    </div>`).join('');
}

/* ---------- 본선 대진표 ---------- */

/**
 * 승자조 1차전 두 판. 추첨으로 정해진 자리다.
 * 여기만 고치면 아래 대진표 전체가 그 결과를 따라 흐른다.
 */
const FINAL_SEEDS = [['C', 'E'], ['A', 'D']];

/**
 * 기록된 본선 경기를 대진표 자리에 끼워 넣는다.
 *
 * 기록에는 몇 차전인지가 남지 않는다. 대신 누가 누구와 붙었는지는 남으므로,
 * 앞선 판이 정해지면 다음 판에 누가 올라오는지도 정해진다 — 그 짝을 가진
 * 경기를 찾으면 그 자리가 채워진다. 같은 두 팀이 두 번 만날 수도 있어
 * (패자조를 뚫고 올라와 결승에서 다시 만나는 경우) 한 번 쓴 기록은
 * 다시 쓰지 않는다.
 */
function finalBracket() {
  const pool = tOf(1)
    .filter(m => m.stage === 'final')
    .slice()
    .sort((a, b) => a.ts - b.ts);
  const used = new Set();

  const take = (a, b) => {
    if (!a || !b) return null;
    const m = pool.find(x => !used.has(x.id)
      && ((x.teamA === a && x.teamB === b) || (x.teamA === b && x.teamB === a)));
    if (m) used.add(m.id);
    return m || null;
  };
  const won = m => (m ? m.winner : null);
  const lost = m => (m ? (m.winner === m.teamA ? m.teamB : m.teamA) : null);

  const wb1 = take(FINAL_SEEDS[0][0], FINAL_SEEDS[0][1]);
  const wb2 = take(FINAL_SEEDS[1][0], FINAL_SEEDS[1][1]);
  const wbf = take(won(wb1), won(wb2));       // 승자조 결승
  const lb1 = take(lost(wb1), lost(wb2));     // 패자 1차전
  const lb2 = take(won(lb1), lost(wbf));      // 패자 2차전
  const fin = take(won(wbf), won(lb2));       // 결승

  return {
    wb1, wb2, wbf, lb1, lb2, fin, won, lost,
    left: pool.filter(x => !used.has(x.id)),
  };
}

/**
 * 대진표 한 칸. 팀이 정해졌으면 이름을, 아니면 자리 이름을 보여준다.
 *
 * 진 팀은 흐리게 둔다. 그래야 "이 판은 끝났다"가 한눈에 보인다 — 아직
 * 안 한 경기의 두 팀과 구분되지 않으면, 붙을 자리를 잡아둔 것뿐인데
 * 결과가 기록된 것으로 읽힌다.
 */
function brTeam(handleOrNull, fallback, cls, isWinner, isLoser) {
  const known = !!handleOrNull;
  const text = known ? teamLabel(handleOrNull) : fallback;
  const kind = known ? cls : 'wait';
  const mark = isWinner ? ' won' : (isLoser ? ' lost' : '');
  return `<div class="br-team ${kind}${mark}">${esc(text)}</div>`;
}

/**
 * 승자조 1차전 한 판. 두 팀은 추첨으로 이미 정해져 있다.
 *
 * 나머지 자리는 이 함수를 쓰지 않는다. 한 자리씩 따로 채워야 하기 때문이다 —
 * 짝이 다 차야 채우면, E팀이 졌는데도 옆자리가 안 정해졌다는 이유로 패자조에
 * 나타나지 않는다.
 */
function brMatch(m, aSeed, bSeed, cls) {
  const a = m ? m.teamA : aSeed;
  const b = m ? m.teamB : bSeed;
  // 아직 안 한 경기에는 vs 를 끼워 넣는다. 자리만 잡아둔 것과 결과가 나온
  // 것을 눈으로 가려내지 못하면, 안 한 경기를 했다고 읽는다.
  return `<div class="br-match">
    ${brTeam(a, '', cls, m && m.winner === a, m && m.winner !== a)}
    ${m ? '' : '<div class="br-vs">vs</div>'}
    ${brTeam(b, '', cls, m && m.winner === b, m && m.winner !== b)}
  </div>`;
}

function renderFinalBracket() {
  const wEl = document.getElementById('winnersBracket');
  const lEl = document.getElementById('losersBracket');
  const fEl = document.getElementById('finalBox');
  const note = document.getElementById('bracketNote');
  if (!wEl || !lEl || !fEl) return;

  const b = finalBracket();
  const champ = b.fin ? b.fin.winner : null;

  wEl.innerHTML = `
    <div class="br-col">
      <div class="br-col-h">1차전</div>
      ${brMatch(b.wb1, FINAL_SEEDS[0][0], FINAL_SEEDS[0][1], 'seed')}
      ${brMatch(b.wb2, FINAL_SEEDS[1][0], FINAL_SEEDS[1][1], 'seed')}
    </div>
    <div class="br-col">
      <div class="br-col-h">2차전</div>
      <div class="br-match spread">
        ${brTeam(b.won(b.wb1), '승자', 'adv', b.wbf && b.wbf.winner === b.won(b.wb1), b.wbf && b.wbf.winner !== b.won(b.wb1))}
        ${brTeam(b.won(b.wb2), '승자', 'adv', b.wbf && b.wbf.winner === b.won(b.wb2), b.wbf && b.wbf.winner !== b.won(b.wb2))}
      </div>
    </div>
    <div class="br-col">
      <div class="br-col-h">승자조 결승</div>
      <div class="br-match">
        ${b.wbf
          ? `<div class="br-team gold">★ ${esc(teamLabel(b.wbf.winner))} 결승 직행</div>`
          : '<div class="br-team gold">★ 결승 직행</div>'}
      </div>
    </div>`;

  lEl.innerHTML = `
    <div class="br-col">
      <div class="br-col-h">패자 1차전</div>
      <div class="br-match">
        ${brTeam(b.lost(b.wb1), '1차전 패자', 'drop', b.lb1 && b.lb1.winner === b.lost(b.wb1), b.lb1 && b.lb1.winner !== b.lost(b.wb1))}
        ${brTeam(b.lost(b.wb2), '1차전 패자', 'drop', b.lb1 && b.lb1.winner === b.lost(b.wb2), b.lb1 && b.lb1.winner !== b.lost(b.wb2))}
      </div>
    </div>
    <div class="br-col">
      <div class="br-col-h">패자 2차전</div>
      <div class="br-match">
        ${brTeam(b.won(b.lb1), '승자', 'adv', b.lb2 && b.lb2.winner === b.won(b.lb1), b.lb2 && b.lb2.winner !== b.won(b.lb1))}
        ${brTeam(b.lost(b.wbf), '승자조 최종 패자', 'drop', b.lb2 && b.lb2.winner === b.lost(b.wbf), b.lb2 && b.lb2.winner !== b.lost(b.wbf))}
      </div>
    </div>
    <div class="br-col">
      <div class="br-col-h">패자조 결승</div>
      <div class="br-match">
        ${b.lb2
          ? `<div class="br-team gold">★ ${esc(teamLabel(b.lb2.winner))} 결승 진출</div>`
          : '<div class="br-team gold">★ 결승 진출</div>'}
      </div>
    </div>`;

  const a = b.won(b.wbf);
  const c = b.won(b.lb2);
  fEl.innerHTML = champ
    ? `<div class="final-box done">
         <div class="final-label">★ 우승 ★</div>
         <div class="final-vs">${esc(teamLabel(champ))}</div>
         <div class="final-note">${esc(teamLabel(b.fin.teamA))} vs ${esc(teamLabel(b.fin.teamB))} 에서 가려졌습니다</div>
       </div>`
    : `<div class="final-box">
         <div class="final-label">★ 결승 ★</div>
         <div class="final-vs">${esc(a ? teamLabel(a) : '무패팀')}
           <span>VS</span> ${esc(c ? teamLabel(c) : '생존팀')}</div>
         <div class="final-note">승자조를 무패로 통과한 팀과, 패자조를 뚫고 살아남은 팀의 대결</div>
       </div>`;

  if (note) {
    // 대진표가 삼키지 못한 기록이 있으면 알려준다. 같은 경기를 두 번 적었거나
    // 대진에 없는 짝을 적으면 여기 남는다 — 조용히 사라지면 찾을 수가 없다.
    note.innerHTML = b.left.length
      ? `대진표에 넣지 못한 본선 기록 ${b.left.length}건: `
        + b.left.map(m => `<b>${esc(teamLabel(m.winner))} 승 `
            + `${esc(teamLabel(m.winner === m.teamA ? m.teamB : m.teamA))}</b>`).join(', ')
        + ' · 같은 경기를 두 번 적었거나 대진에 없는 짝입니다. 아래 기록에서 지워주세요.'
      : '';
  }
}

function renderGroupTable() {
  const tbody = document.querySelector('#groupTable tbody');
  if (!tbody) return;
  const rows = groupStandings();
  const anyPlayed = rows.some(r => r.played > 0);

  tbody.innerHTML = rows.map(r => {
    const rate = r.played ? Math.round((r.wins / r.played) * 1000) / 10 : 0;
    // 자기 순위까지의 팀 수가 진출 정원을 넘지 않아야 진출 확정이다.
    // 정원 경계에서 동률이면 그 팀들은 아직 확정이 아니라 '경합' 상태다.
    const upTo = rows.filter(o => o.rank <= r.rank).length;
    const settled = anyPlayed && upTo <= ADVANCING;
    const contesting = anyPlayed && !settled && r.rank <= ADVANCING;
    const tag = settled ? '<span class="adv-tag">본선</span>'
              : contesting ? '<span class="vie-tag">경합</span>' : '';
    return `<tr class="${settled ? 'is-adv' : ''}">
      <td class="rank-cell ${anyPlayed ? medalClass(r.rank) : ''}">${anyPlayed ? r.rank : '-'}${r.tied && anyPlayed ? '<span class="tie-tag">동률</span>' : ''}</td>
      <td><b>${esc(r.label)}</b> ${tag}</td>
      <td>${r.played}</td>
      <td class="win-txt">${r.wins}</td>
      <td class="loss-txt">${r.losses}</td>
      <td>${rate}%</td>
    </tr>`;
  }).join('');

  const note = document.getElementById('groupNote');
  if (note) {
    const played = tOf(1).filter(m => m.stage === 'group').length;
    const hasTie = anyPlayed && rows.some(r =>
      r.rank <= ADVANCING && rows.filter(o => o.rank <= r.rank).length > ADVANCING);
    note.innerHTML = anyPlayed
      ? `예선 ${played}경기 반영 · 상위 ${ADVANCING}팀이 본선에 진출합니다.`
        + (hasTie ? ' <b style="color:var(--amber);">마지막 진출 자리를 두고 동률이 있습니다 — 경합 팀 중 진출 팀은 따로 정하세요.</b>' : '')
      : '아직 기록된 예선 경기가 없습니다. 경기를 기록하면 순위가 자동으로 계산됩니다.';
  }
}

/** 예선 전체 대진(팀 조합)과 각 경기의 기록 여부 */
function groupFixtures() {
  const list = [];
  for (let i = 0; i < TOURNAMENT_TEAMS.length; i++) {
    for (let j = i + 1; j < TOURNAMENT_TEAMS.length; j++) {
      const a = TOURNAMENT_TEAMS[i].id;
      const b = TOURNAMENT_TEAMS[j].id;
      const match = tOf(1).find(m => m.stage === 'group'
        && ((m.teamA === a && m.teamB === b) || (m.teamA === b && m.teamB === a)));
      list.push({ a, b, match: match || null });
    }
  }
  return list;
}

function renderGroupFixtures() {
  const box = document.getElementById('groupFixtures');
  const note = document.getElementById('fixtureNote');
  if (!box || !note) return;

  const list = groupFixtures();
  const done = list.filter(f => f.match).length;

  note.textContent = tourEditable()
    ? `${list.length}경기 중 ${done}경기 완료 · 이긴 팀을 누르면 바로 기록되고 위 순위표에 반영됩니다.`
    : `${list.length}경기 중 ${done}경기 완료.`;

  box.innerHTML = list.map(f => {
    if (f.match) {
      const loser = f.match.winner === f.match.teamA ? f.match.teamB : f.match.teamA;
      return `<div class="fx done">
        <span class="fx-pair">
          <b class="win-txt">${esc(teamLabel(f.match.winner))}</b>
          <span class="fx-vs">승</span>
          <span class="loss-txt">${esc(teamLabel(loser))}</span>
        </span>
        ${tourDeletable() ? `<button class="btn-mini btn-reject" data-tdel="${f.match.id}">삭제</button>` : ''}
      </div>`;
    }
    return `<div class="fx">
      <span class="fx-pair">${esc(teamLabel(f.a))}<span class="fx-vs">vs</span>${esc(teamLabel(f.b))}</span>
      ${tourEditable()
        ? `<span class="fx-actions">
             <button class="btn-mini btn-approve" data-fx="${f.a}:${f.b}:${f.a}">${esc(teamLabel(f.a))} 승</button>
             <button class="btn-mini btn-approve" data-fx="${f.a}:${f.b}:${f.b}">${esc(teamLabel(f.b))} 승</button>
           </span>`
        : '<span class="fx-todo">미진행</span>'}
    </div>`;
  }).join('');
}

function renderTournamentForm() {
  const form = document.getElementById('tForm');
  const hint = document.getElementById('tFormHint');
  if (!form || !hint) return;

  // 1회차는 끝난 대회다. 고칠 일이 없으므로 입력칸도, 안내도 띄우지 않는다.
  const on = tourEditable();
  form.style.display = on ? 'block' : 'none';
  hint.style.display = 'none';
  if (!on) return;

  // 팀 선택지는 한 번만 채운다
  const selA = document.getElementById('tTeamA');
  if (selA && !selA.options.length) {
    const opts = TOURNAMENT_TEAMS.map(t => `<option value="${t.id}">${esc(t.label)}</option>`).join('');
    selA.innerHTML = opts;
    document.getElementById('tTeamB').innerHTML = opts;
    document.getElementById('tTeamB').selectedIndex = 1;
  }
  syncWinnerOptions();
}

/** 승리 팀 선택지를 현재 고른 두 팀으로 맞춘다 */
function syncWinnerOptions() {
  const a = document.getElementById('tTeamA');
  const b = document.getElementById('tTeamB');
  const w = document.getElementById('tWinner');
  if (!a || !b || !w) return;
  const prev = w.value;
  w.innerHTML = [a.value, b.value]
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .map(id => `<option value="${id}">${esc(teamLabel(id))} 승리</option>`)
    .join('');
  if ([a.value, b.value].includes(prev)) w.value = prev;
}

function renderTournamentLog() {
  const el = document.getElementById('tMatchLog');
  if (!el) return;
  const rows = tOf(1);
  if (!rows.length) {
    el.innerHTML = '<div class="log-empty">아직 기록된 대회 경기가 없습니다.</div>';
    return;
  }

  el.innerHTML = [...rows].reverse().map(m => {
    const loser = m.winner === m.teamA ? m.teamB : m.teamA;
    return `<div class="tlog">
      <div class="tlog-top">
        <span class="stage-tag ${m.stage}">${m.stage === 'group' ? '예선' : '본선'}</span>
        <span class="tlog-teams">
          <b class="win-txt">${esc(teamLabel(m.winner))}</b>
          <span class="tlog-vs">승</span>
          <span class="loss-txt">${esc(teamLabel(loser))}</span>
        </span>
        ${m.note ? `<span class="tlog-note">${esc(m.note)}</span>` : ''}
        ${tourDeletable() ? `<button class="btn-mini btn-reject" data-tdel="${m.id}">삭제</button>` : ''}
      </div>
      <div class="tlog-meta">등록자 : ${esc(m.recordedBy || '-')} · ${formatDateTime(m.ts)}</div>
    </div>`;
  }).join('');
}

/* ---------- 진행 중인 회차 화면 ---------- */

/** 조편성 */
function renderKoTeams() {
  const el = document.getElementById('koTeams');
  if (!el) return;
  el.innerHTML = KO_TEAMS.map(t => `
    <div class="team-card">
      <div class="tc-name">${esc(t.label)}</div>
      <div class="tc-list">${t.members.map(h => `<div>${esc(h)}</div>`).join('')}</div>
    </div>`).join('');
}

/**
 * 한 경기의 양쪽 이름칸. 숫자는 그 경기에서 가져간 판 수다 (3판 2선승).
 * `ser` 가 없으면 아직 한 판도 안 치른 것이다.
 */
function koSide(id, waitText, ser) {
  const known = !!id;
  const text = known ? koLabel(id) : waitText;
  const n = known && ser ? (ser.wins[id] || 0) : null;
  const win = ser && ser.winner === id;
  const lose = ser && ser.winner && known && ser.winner !== id;
  return `<div class="ko-side${known ? '' : ' wait'}${win ? ' won' : ''}${lose ? ' lost' : ''}">
    <span class="ko-nm">${esc(text)}</span>
    ${n != null ? `<span class="ko-sc">${n}</span>` : ''}
  </div>`;
}

/** 대진표 — 여섯 판을 치르는 차례대로 */
function renderKoBoard() {
  const el = document.getElementById('koBoard');
  if (!el) return;
  const b = koBracket();

  el.innerHTML = KO_STAGES.map(st => {
    const ser = b.ser[st.id];
    const [a, c] = b.pair[st.id];
    const ready = !!a && !!c;
    const started = ser.games.length > 0;
    const state = ser.winner ? 'done' : (started ? 'live' : (ready ? 'ready' : 'wait'));
    const stateTag = ser.winner ? ''
      : started ? '<span class="ko-tag live">진행 중</span>'
      : ready ? '<span class="ko-tag ready">진행 예정</span>'
      : '<span class="ko-tag">앞 경기 대기</span>';

    // 치른 판을 하나씩 적는다. 지우는 것은 마지막 판부터만 된다 —
    // 가운데를 지우면 몇 번째 판인지가 어긋난다.
    const last = ser.games[ser.games.length - 1];
    const games = ser.games.length
      ? `<div class="ko-games">${ser.games.map(g => `
          <span class="ko-game">
            <b>${g.game}차전</b> ${esc(koLabel(g.winner))} 승
            ${tourDeletable() && last && g.id === last.id
              ? `<button class="ko-gx" data-tdel="${g.id}" title="이 판 지우기">×</button>` : ''}
          </span>`).join('')}</div>`
      : '';

    // 관리자는 다음 판의 이긴 팀을 누른다. 먼저 2승하면 그 경기는 끝난다.
    const next = ser.games.length + 1;
    const buttons = (tourEditable() && ready && !ser.winner && next <= KO_MAX_GAMES)
      ? `<div class="ko-btns">
           <span class="ko-btns-k">${next}차전 승리</span>
           ${[a, c].map(side =>
             `<button class="btn-mini btn-approve" data-ko="${st.id}:${a}:${c}:${side}">${esc(koLabel(side))}</button>`
           ).join('')}
         </div>`
      : '';

    return `<div class="ko-row ${state}">
      <div class="ko-head">
        <span class="ko-stage">${esc(st.label)}</span>
        <!-- 한 판도 안 치른 칸에는 차전 목록이 없어, 여기가 3판 2선승이라는
             것이 보이지 않는다. 칸마다 적어둔다. -->
        <span class="ko-bo">${KO_MAX_GAMES}판 ${KO_WIN_GAMES}선승</span>
        ${stateTag}
        ${ser.winner ? `<span class="ko-win">${esc(koLabel(ser.winner))} 승</span>` : ''}
      </div>
      <div class="ko-pair">
        ${koSide(a, st.wait[0], started ? ser : null)}
        <span class="ko-vs">${started ? ':' : 'vs'}</span>
        ${koSide(c, st.wait[1], started ? ser : null)}
      </div>
      ${games}
      <div class="ko-note">${esc(st.note)}</div>
      ${buttons}
    </div>`;
  }).join('');

  // 최종 순위
  const box = document.getElementById('koResult');
  if (box) {
    const champ = b.place[1];
    const rows = [1, 2, 3, 4]
      .filter(n => b.place[n])
      .map(n => `<div class="ko-place p${n}"><span class="ko-pn">${n}위</span>`
        + `<span class="ko-pt">${esc(koLabel(b.place[n]))}</span></div>`).join('');
    // 순위는 뒤에서부터 정해진다 — 패자전이 끝나야 4위가, 결승이 끝나야 1·2위가 나온다.
    // "경기가 없다"고 적으면 두 판을 치르고도 아무 일도 없는 것처럼 보인다.
    const left = KO_STAGES.filter(st => !b.ser[st.id].winner).map(st => st.label);
    box.innerHTML = champ
      ? `<div class="final-box done">
           <div class="final-label">★ 우승 ★</div>
           <div class="final-vs">${esc(koLabel(champ))}</div>
         </div>
         <div class="ko-places">${rows}</div>`
      : `${rows ? `<div class="ko-places">${rows}</div>` : ''}
         <div class="foot-note"${rows ? '' : ' style="margin-top:0;"'}>
           아직 ${esc(left.join(' · '))} 이(가) 남았습니다 ·
           패자전이 끝나면 4위부터 차례로 정해집니다.
         </div>`;
  }
}

/**
 * 가장 마지막에 올린 판. 되돌리기는 언제나 이것부터다 —
 * 서버도 뒤에서부터만 지우게 막아두었으므로 이 한 판은 늘 지울 수 있다.
 */
function koLastGame() {
  const rows = tOf(TOURNAMENT_LATEST);
  if (!rows.length) return null;
  return [...rows].sort((a, b) => (b.ts - a.ts) || ((b.id || 0) - (a.id || 0)))[0];
}

/** '최종전 2차전 · C팀 승' 처럼 한 줄로 적는다 */
function koGameText(m) {
  const name = (KO_STAGES.find(x => x.id === m.stage) || {}).label || m.stage;
  return `${name}${m.game ? ` ${m.game}차전` : ''} · ${koLabel(m.winner)} 승`;
}

/**
 * 잘못 누른 것을 되돌리는 줄.
 *
 * 판마다 붙은 × 로도 지울 수 있지만 그것은 작고 눈에 안 띈다. 방금 한 번
 * 잘못 누른 경우가 대부분이라, 마지막 한 판을 크게 되돌릴 자리를 따로 둔다.
 */
function renderKoUndo() {
  const box = document.getElementById('koUndo');
  if (!box) return;
  const last = tourEditable() ? koLastGame() : null;
  box.hidden = !last;
  if (!last) return;
  // 되돌리기는 리더·웹마스터만. 단추만 숨기면 왜 안 되는지 몰라 헤매므로 까닭을 적는다.
  box.innerHTML = `<span class="ko-undo-t">방금 기록 · <b>${esc(koGameText(last))}</b></span>`
    + (tourDeletable()
        ? `<button type="button" class="btn-mini btn-reject" data-koundo="${last.id}">되돌리기</button>`
        : `<span class="ko-undo-no">되돌리기는 리더·웹마스터만 할 수 있습니다</span>`);
}

/** 경기 기록 */
function renderKoLog() {
  const el = document.getElementById('koLog');
  if (!el) return;
  const rows = tOf(TOURNAMENT_LATEST);
  if (!rows.length) {
    el.innerHTML = '<div class="log-empty">아직 기록된 경기가 없습니다.</div>';
    return;
  }
  const name = (id) => (KO_STAGES.find(s => s.id === id) || {}).label || id;
  el.innerHTML = [...rows].sort((a, b) => b.ts - a.ts).map(m => {
    const loser = m.winner === m.teamA ? m.teamB : m.teamA;
    return `<div class="tlog">
      <div class="tlog-top">
        <span class="stage-tag final">${esc(name(m.stage))}${m.game ? ` ${m.game}차전` : ''}</span>
        <span class="tlog-teams">
          <b class="win-txt">${esc(koLabel(m.winner))}</b>
          <span class="tlog-vs">승</span>
          <span class="loss-txt">${esc(koLabel(loser))}</span>
        </span>
      </div>
      <div class="tlog-meta">등록자 : ${esc(m.recordedBy || '-')} · ${formatDateTime(m.ts)}</div>
    </div>`;
  }).join('');
}

/** 회차 고르는 줄 */
function renderTourEdition() {
  // 메뉴 이름 옆에 지금 몇 회차가 도는지 적는다. 글자를 박아두면 다음 회차에
  // 바꾸는 것을 잊으므로 TOURNAMENT_LATEST 에서 만들어 쓴다.
  const sub = document.getElementById('tourTabSub');
  if (sub) sub.textContent = `(${TOURNAMENT_LATEST}회차 진행중)`;

  const sel = document.getElementById('tourEdSelect');
  if (sel) {
    if (!sel.options.length) {
      sel.innerHTML = TOURNAMENT_EDITIONS
        .map(e => `<option value="${e.id}">${esc(e.label)} (${esc(e.state)})</option>`).join('');
    }
    if (sel.value !== String(tourEdition)) sel.value = String(tourEdition);
  }

  const note = document.getElementById('tourEdNote');
  if (note) note.textContent = tourLive() ? '' : '끝난 대회입니다 · 보기만 할 수 있습니다';
  for (const ed of TOURNAMENT_EDITIONS) {
    const box = document.getElementById('tourEd' + ed.id);
    if (box) box.style.display = tourEdition === ed.id ? '' : 'none';
  }
}

function selectTourEdition(v) {
  const n = Number(v);
  if (!TOURNAMENT_EDITIONS.some(e => e.id === n)) return;
  tourEdition = n;
  renderTournament();
}

function renderTournament() {
  renderTourEdition();
  // 1회차 (끝난 대회)
  renderTeamCards();
  renderFinalTeamCards();
  renderFinalBracket();
  renderGroupTable();
  renderGroupFixtures();
  renderTournamentForm();
  renderTournamentLog();
  // 진행 중인 회차
  renderKoTeams();
  renderKoBoard();
  renderKoUndo();
  renderKoLog();
}

async function recordTournamentMatch() {
  const stage = document.getElementById('tStage').value;
  const teamA = document.getElementById('tTeamA').value;
  const teamB = document.getElementById('tTeamB').value;
  const winner = document.getElementById('tWinner').value;
  const note = document.getElementById('tNote').value.trim();

  if (teamA === teamB) return showToast('서로 다른 두 팀을 선택해주세요.');

  try {
    await apiPost('/api/tournament', { action: 'record', stage, teamA, teamB, winner, note });
    document.getElementById('tNote').value = '';
    await loadTournament();
    renderTournament();
    showToast(`${teamLabel(winner)} 승리로 기록했습니다.`);
  } catch (e) { showToast(e.message); }
}

/** 예선 대진에서 이긴 팀 버튼을 눌러 바로 기록 */
async function recordFixture(a, b, winner) {
  try {
    await apiPost('/api/tournament', { action: 'record', stage: 'group', teamA: a, teamB: b, winner });
    await loadTournament();
    renderTournament();
    showToast(`${teamLabel(winner)} 승리로 기록했습니다.`);
  } catch (e) { showToast(e.message); }
}

/** 방금 올린 한 판을 되돌린다 */
async function undoKo(id) {
  const m = tOf(TOURNAMENT_LATEST).find(x => String(x.id) === String(id));
  if (!m) return;
  if (!confirm(`${koGameText(m)}\n이 기록을 되돌릴까요?`)) return;
  try {
    await apiPost('/api/tournament', { action: 'delete', id: Number(id) });
    await loadTournament();
    renderTournament();
    showToast(`되돌렸습니다 · ${koGameText(m)}`);
  } catch (e) { showToast(e.message); }
}

async function deleteTournamentMatch(id) {
  // 대회 경기는 순위표 점수와 무관하다. 1회차 예선만 순위표(예선 순위)를 만든다.
  const m = tMatches.find(x => String(x.id) === String(id));
  const ko = m && Number(m.edition || 1) === TOURNAMENT_LATEST;
  const msg = ko
    ? `${koGameText(m)}\n이 기록을 지울까요?`
    : '이 대회 경기 기록을 삭제할까요? 예선 순위에서도 함께 빠집니다.';
  if (!confirm(msg)) return;
  try {
    await apiPost('/api/tournament', { action: 'delete', id: Number(id) });
    await loadTournament();
    renderTournament();
    showToast('기록을 삭제했습니다.');
  } catch (e) { showToast(e.message); }
}

function initTournamentEvents() {
  const a = document.getElementById('tTeamA');
  const b = document.getElementById('tTeamB');
  if (a) a.addEventListener('change', syncWinnerOptions);
  if (b) b.addEventListener('change', syncWinnerOptions);

  const btn = document.getElementById('tRecordBtn');
  if (btn) btn.addEventListener('click', recordTournamentMatch);

  const log = document.getElementById('tMatchLog');
  if (log) log.addEventListener('click', e => {
    const id = e.target.dataset && e.target.dataset.tdel;
    if (id) deleteTournamentMatch(id);
  });

  const fx = document.getElementById('groupFixtures');
  if (fx) fx.addEventListener('click', e => {
    const d = e.target.dataset || {};
    if (d.tdel) return deleteTournamentMatch(d.tdel);
    if (d.fx) {
      const [a, b, winner] = d.fx.split(':');
      recordFixture(a, b, winner);
    }
  });

  const sel = document.getElementById('tourEdSelect');
  if (sel) sel.addEventListener('change', () => selectTourEdition(sel.value));

  // 대진표와 기록. 두 군데 모두 삭제 단추가 있다.
  for (const id of ['koBoard', 'koLog', 'koUndo']) {
    const box = document.getElementById(id);
    if (!box) continue;
    box.addEventListener('click', e => {
      const d = e.target.dataset || {};
      if (d.koundo) return undoKo(d.koundo);
      if (d.tdel) return deleteTournamentMatch(d.tdel);
      if (d.ko) {
        const [stage, a, b, winner] = d.ko.split(':');
        recordKo(stage, a, b, winner);
      }
    });
  }
}

/** 한 판의 결과를 올린다. 몇 번째 판인지는 서버가 센다. */
async function recordKo(stage, teamA, teamB, winner) {
  const name = (KO_STAGES.find(x => x.id === stage) || {}).label || stage;
  const game = koSeries(stage).games.length + 1;
  const loser = winner === teamA ? teamB : teamA;
  if (!confirm(`${name} ${game}차전 · ${koLabel(winner)} 승 (${koLabel(loser)} 패)\n이대로 기록할까요?`)) return;
  try {
    await apiPost('/api/tournament', { action: 'record', stage, teamA, teamB, winner });
    await loadTournament();
    renderTournament();
    const ser = koSeries(stage);
    showToast(ser.winner
      ? `${name} 종료 · ${koLabel(ser.winner)} ${ser.wins[ser.winner]}:${ser.wins[loser] || 0} 승리`
      : `${name} ${game}차전 · ${koLabel(winner)} 승리로 기록했습니다.`);
  } catch (e) { showToast(e.message); }
}

/* ---------- 게시판 ---------- */

/** 내가 쓴 글·댓글인가. 아이디는 로그인과 마찬가지로 대소문자를 가리지 않는다. */
function isMine(row) {
  return !!me && String(row.author).toLowerCase() === me.handle.toLowerCase();
}


function renderBoard() {
  const list = document.getElementById('postList');
  const count = document.getElementById('postCount');
  const bar = document.getElementById('postAdminBar');
  if (!list || !count || !bar) return;

  bar.style.display = canStaff() && posts.length ? 'flex' : 'none';
  const meBox = document.getElementById('postMe');
  if (meBox && me) meBox.textContent = me.handle;
  const checkAll = document.getElementById('postCheckAll');
  if (checkAll) checkAll.checked = false;

  count.textContent = posts.length ? `총 ${posts.length}개의 글` : '';

  if (!posts.length) {
    list.innerHTML = '<div class="log-empty">아직 등록된 글이 없습니다. 첫 의견을 남겨주세요.</div>';
    return;
  }

  list.innerHTML = posts.map(p => `
    <div class="post" data-post="${p.id}">
      <div class="post-head">
        ${canStaff() ? `<input type="checkbox" class="post-pick" value="${p.id}">` : ''}
        <span class="post-author">${esc(p.author)}</span>
        <span class="post-date">${formatDateTime(p.createdAt)}</span>
        ${p.updatedAt ? '<span class="post-edited">수정됨</span>' : ''}
        <span class="post-actions">
          ${isMine(p) ? `<button class="btn-mini btn-edit" data-edit="${p.id}">수정</button>` : ''}
          ${isMine(p) || canStaff() ? `<button class="btn-mini btn-reject" data-del="${p.id}">삭제</button>` : ''}
        </span>
      </div>
      <div class="post-body">${esc(p.body)}</div>
      ${renderComments(p)}
    </div>`).join('');
}

function renderComments(post) {
  const list = post.comments || [];
  const open = openCommentForm === post.id;

  const items = list.map(c => `
    <div class="cmt">
      <div class="cmt-head">
        <span class="cmt-author">${esc(c.author)}</span>
        <span class="cmt-date">${formatDateTime(c.createdAt)}</span>
        <span class="cmt-actions">
          ${isMine(c) || canStaff() ? `<button class="btn-mini btn-reject" data-cdel="${c.id}">삭제</button>` : ''}
        </span>
      </div>
      <div class="cmt-body">${esc(c.body)}</div>
    </div>`).join('');

  const form = open && me ? `
    <div class="cmt-form">
      <textarea class="cmt-text" data-cbody="${post.id}" maxlength="300" rows="2" placeholder="${esc(me.handle)} 님으로 댓글을 남깁니다."></textarea>
      <button class="btn-mini btn-approve" data-csubmit="${post.id}">댓글 등록</button>
    </div>` : '';

  return `<div class="cmt-wrap">
    ${items}
    <button class="cmt-toggle" data-ctoggle="${post.id}">${open ? '✕ 댓글 쓰기 닫기' : `💬 댓글 ${list.length}${list.length ? '개' : ' 쓰기'}`}</button>
    ${form}
  </div>`;
}

async function createComment(postId) {
  const body = document.querySelector(`[data-cbody="${postId}"]`).value.trim();
  if (!body) return showToast('댓글 내용을 입력해주세요.');

  try {
    await apiPost('/api/post', { action: 'comment', postId: Number(postId), body });
    openCommentForm = null;
    await loadPosts();
    renderBoard();
    showToast('댓글을 등록했습니다.');
  } catch (e) { showToast(e.message); }
}

/** 댓글 삭제: 내가 쓴 댓글과 관리자만. 서버도 같이 막는다. */
async function deleteComment(id) {
  if (!confirm('이 댓글을 삭제할까요?')) return;
  try {
    await apiPost('/api/post', { action: 'removeComment', id: Number(id) });
    await loadPosts();
    renderBoard();
    showToast('댓글을 삭제했습니다.');
  } catch (e) { showToast(e.message); }
}

async function createPost() {
  const body = document.getElementById('postBody').value.trim();
  if (!body) return showToast('내용을 입력해주세요.');

  try {
    await apiPost('/api/post', { action: 'create', body });
    document.getElementById('postBody').value = '';
    await loadPosts();
    renderBoard();
    showToast('글을 등록했습니다.');
  } catch (e) { showToast(e.message); }
}

/** 수정: 글쓴이만 할 수 있다. 관리자에게도 삭제 권한만 있다. */
function showEditModal(id) {
  const post = posts.find(p => p.id === Number(id));
  if (!post) return;
  openModal(`
    <h3>글 수정</h3>
    <label>내용</label>
    <textarea id="editBody" maxlength="1000" rows="5">${esc(post.body)}</textarea>
    <div class="modal-error" id="editErr"></div>
    <button class="btn" id="editSubmit">수정하기</button>
    <button class="btn-ghost" style="width:100%;margin-top:8px;" onclick="closeModal()">취소</button>
  `);
  const err = document.getElementById('editErr');
  document.getElementById('editSubmit').addEventListener('click', async () => {
    const body = document.getElementById('editBody').value.trim();
    if (!body) { err.textContent = '내용을 입력해주세요.'; return; }
    try {
      await apiPost('/api/post', { action: 'update', id: Number(id), body });
      closeModal();
      await loadPosts();
      renderBoard();
      showToast('글을 수정했습니다.');
    } catch (e) { err.textContent = e.message; }
  });
}

/** 삭제: 내가 쓴 글과 관리자만. 서버도 같이 막는다. */
async function deletePost(id) {
  if (!confirm('이 글을 삭제할까요?\n\n달린 댓글도 함께 사라집니다.')) return;
  try {
    await apiPost('/api/post', { action: 'remove', id: Number(id) });
    await loadPosts();
    renderBoard();
    showToast('글을 삭제했습니다.');
  } catch (e) { showToast(e.message); }
}

async function deleteSelectedPosts() {
  const ids = Array.from(document.querySelectorAll('.post-pick:checked')).map(el => Number(el.value));
  if (!ids.length) return showToast('삭제할 글을 선택해주세요.');
  if (!confirm(`선택한 ${ids.length}개의 글을 삭제할까요?`)) return;
  try {
    const d = await apiPost('/api/post', { action: 'removeMany', ids });
    await loadPosts();
    renderBoard();
    showToast(`${d.deleted}개의 글을 삭제했습니다.`);
  } catch (e) { showToast(e.message); }
}

async function deleteAllPosts() {
  if (!posts.length) return showToast('삭제할 글이 없습니다.');
  if (!confirm(`게시판의 글 ${posts.length}개를 모두 삭제할까요?\n\n되돌릴 수 없습니다.`)) return;
  try {
    const d = await apiPost('/api/post', { action: 'clear' });
    await loadPosts();
    renderBoard();
    showToast(`${d.deleted}개의 글을 모두 삭제했습니다.`);
  } catch (e) { showToast(e.message); }
}

function initBoardEvents() {
  const submit = document.getElementById('postSubmit');
  if (submit) submit.addEventListener('click', createPost);

  const list = document.getElementById('postList');
  if (list) list.addEventListener('click', e => {
    const d = e.target.dataset || {};
    if (d.edit) showEditModal(d.edit);
    if (d.del) deletePost(d.del);
    if (d.ctoggle) {
      if (!isLoggedIn()) { showLoginModal(); return; }
      openCommentForm = openCommentForm === Number(d.ctoggle) ? null : Number(d.ctoggle);
      renderBoard();
    }
    if (d.csubmit) createComment(d.csubmit);
    if (d.cdel) deleteComment(d.cdel);
  });

  const checkAll = document.getElementById('postCheckAll');
  if (checkAll) checkAll.addEventListener('change', () => {
    document.querySelectorAll('.post-pick').forEach(el => { el.checked = checkAll.checked; });
  });

  const sel = document.getElementById('postDeleteSelected');
  if (sel) sel.addEventListener('click', deleteSelectedPosts);
  const all = document.getElementById('postDeleteAll');
  if (all) all.addEventListener('click', deleteAllPosts);
}

/* ---------- 토스트 / 모달 ---------- */

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

function openModal(html, forced) {
  document.getElementById('modalContent').innerHTML = html;
  const overlay = document.getElementById('modalOverlay');
  overlay.classList.add('show');
  overlay.classList.toggle('force', !!forced);
}
function closeModal() {
  document.getElementById('modalOverlay').classList.remove('show');
}
window.closeModal = closeModal;

/* ---------- 권한 ---------- */

/* 네 단이다: 일반 < 관리자 < 웹마스터 < 리더.
   속값은 데이터베이스에 적힌 그대로 두고 보이는 이름만 여기서 정한다.
   서버의 api/_lib.js 와 같아야 한다. */
const ROLE_LABEL = {
  member: '일반', staff: '관리자', admin: '웹마스터', master: '리더',
};
const ROLE_RANK = { member: 1, staff: 2, admin: 3, master: 4 };

function isLoggedIn() { return !!me; }
/**
 * 리더·웹마스터인가.
 *
 * 2026-11 부터 운영은 평평하다 — 로그인한 회원(관리자)이 거의 모든 일을
 * 한다. 이 문은 둘에게만 남겨둔 여섯 가지에만 쓴다 (api/_lib.js 의
 * requireAdmin 과 같은 목록이다).
 */
function isAdmin()    { return !!me && ROLE_RANK[me.role] >= ROLE_RANK.admin; }
/** 관리자 이상인가 — 관리자 화면에 들어갈 수 있는 사람 */
function canStaff()   { return !!me && ROLE_RANK[me.role] >= ROLE_RANK.staff; }

/* ---------- 인증 UI ---------- */

function renderAuthBar() {
  const bar = document.getElementById('authBar');
  bar.innerHTML = me
    ? `<span class="auth-user">${esc(ROLE_LABEL[me.role] || ROLE_LABEL.member)} · ${esc(me.handle)}</span>
       <button class="auth-btn" id="btnChangePw">비밀번호 변경</button>
       <button class="auth-btn" id="btnLogout">로그아웃</button>`
    : `<button class="auth-btn" id="btnSignup">회원가입</button>
       <button class="auth-btn" id="btnFindPw">비밀번호 찾기</button>
       <button class="auth-btn" id="btnLogin">로그인</button>`;

  const on = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  };
  on('btnChangePw', () => showChangePasswordModal());
  on('btnLogout', doLogout);
  on('btnSignup', showSignupModal);
  on('btnFindPw', showFindPwModal);
  on('btnLogin', showLoginModal);
  renderGates();
}

/** 권한에 따라 보이고 안 보이고를 한 곳에서 정한다 */
function renderGates() {
  const set = (id, show) => {
    const el = document.getElementById(id);
    if (el) el.style.display = show ? 'block' : 'none';
  };
  // 리폿 — 로그인하면 승패를 기록할 수 있다
  set('reportGate', !isLoggedIn());
  set('reportBox', isLoggedIn());
  // 게시판 — 로그인해야 글을 쓴다
  set('postGate', !isLoggedIn());
  set('postForm', isLoggedIn());
  // 관리자 화면 — 관리자 이상만
  set('adminLocked', !canStaff());
  set('adminAuthed', canStaff());

  const rolePanel = document.getElementById('rolePanel');
  if (rolePanel) rolePanel.style.display = canStaff() ? 'block' : 'none';
  const defPanel = document.getElementById('defSlotPanel');
  if (defPanel) defPanel.style.display = isAdmin() ? 'block' : 'none';
  // 되돌릴 수 없는 일(전체 초기화·가져오기)이라 리더·웹마스터에게만 연다
  const dataPanel = document.getElementById('dataPanel');
  if (dataPanel) dataPanel.style.display = isAdmin() ? 'block' : 'none';
}

/* ---------- 로그인 · 회원가입 · 비밀번호 ---------- */

function showLoginModal() {
  const id = savedId();
  const keep = keepPref();
  // 진짜 <form> 으로 두어야 브라우저가 "비밀번호를 저장할까요?" 를 띄워준다.
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>로그인</h3>
    <form id="loginForm" autocomplete="on">
      <label>ID</label>
      <input type="text" id="loginId" name="username" autocomplete="username" value="${esc(id)}">
      <label>비밀번호</label>
      <input type="password" id="loginPw" name="password" autocomplete="current-password">
      <label class="check-line">
        <input type="checkbox" id="loginKeep" ${keep ? 'checked' : ''}>
        <span>로그인 상태 유지</span>
      </label>
      <div class="modal-error" id="loginErr"></div>
      <button class="btn" type="submit" id="loginSubmit">로그인</button>
    </form>
    <div class="foot-note">아이디는 대소문자를 가리지 않습니다 · 초기 비밀번호는 1234입니다.</div>
    <div class="foot-note">체크해두면 <b>30일 동안</b> 다시 치지 않아도 됩니다 ·
      여럿이 쓰는 컴퓨터라면 체크를 풀어주세요.</div>`);

  document.getElementById('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    doLogin();
  });
  // 아이디가 이미 채워져 있으면 비밀번호 칸부터
  const first = document.getElementById(id ? 'loginPw' : 'loginId');
  if (first) first.focus();
}

async function doLogin() {
  const id = document.getElementById('loginId').value.trim();
  const password = document.getElementById('loginPw').value;
  const keepEl = document.getElementById('loginKeep');
  const remember = !keepEl || keepEl.checked;
  const err = document.getElementById('loginErr');
  err.textContent = '';
  try {
    const d = await apiPost('/api/account', { action: 'login', id, password, remember });
    authToken = d.token;
    me = d.account;
    // 아이디는 서버가 돌려준 정확한 표기로 적어둔다 (대소문자를 가리지 않으므로)
    saveLogin(d.token, d.account.handle, remember);
    closeModal();
    renderAuthBar();
    await refreshAll();
    showToast(`${me.handle} 님, 반갑습니다.`);
    runRequiredSetup();
  } catch (e) { err.textContent = e.message; }
}

/* ---------- 로그인 직후 반드시 거치는 절차 ---------- */

/**
 * 초기 비밀번호(1234)를 그대로 쓰고 있거나 이메일이 없으면 창을 띄운다.
 * 둘 다 비밀번호를 잊었을 때 본인을 확인할 방법이 없어지는 문제라,
 * 창을 닫거나 건너뛸 수 없게 한다. 비밀번호를 먼저 받고 이메일을 받는다.
 */
function runRequiredSetup() {
  if (!me) return;
  if (me.mustChangePw) { showForcedPwModal(); return; }
  if (me.mustSetEmail) { showForcedEmailModal(); return; }
}

function showForcedPwModal() {
  openModal(`
    <h3>비밀번호를 바꿔주세요</h3>
    <div class="foot-note" style="margin-top:0;">지금은 초기 비밀번호(1234)를 그대로 쓰고 있습니다 ·
      <b>다른 사람이 그대로 로그인할 수 있으니</b> 반드시 바꿔주세요.</div>
    <label>새 비밀번호 (4자 이상)</label>
    <input type="password" id="fcPw1" autocomplete="new-password">
    <label>새 비밀번호 확인</label>
    <input type="password" id="fcPw2" autocomplete="new-password">
    <div class="modal-error" id="fcErr"></div>
    <button class="btn" id="fcSubmit">변경하기</button>`, true);
  const go = () => doForcedPwChange();
  document.getElementById('fcSubmit').addEventListener('click', go);
  document.getElementById('fcPw2').addEventListener('keydown', e => {
    if (e.key === 'Enter') go();
  });
}

async function doForcedPwChange() {
  const p1 = document.getElementById('fcPw1').value;
  const p2 = document.getElementById('fcPw2').value;
  const err = document.getElementById('fcErr');
  err.textContent = '';
  if (p1 !== p2) { err.textContent = '새 비밀번호가 서로 일치하지 않습니다.'; return; }
  try {
    await apiPost('/api/account', { action: 'changePw', password: p1 });
    me = { ...me, mustChangePw: false };
    showToast('비밀번호가 변경되었습니다.');
    if (me.mustSetEmail) { showForcedEmailModal(); return; }
    closeModal();
  } catch (e) { err.textContent = e.message; }
}

function showForcedEmailModal() {
  openModal(`
    <h3>이메일 주소를 등록해주세요</h3>
    <div class="foot-note" style="margin-top:0;">등록된 이메일 주소가 없습니다.</div>
    <label>이메일 주소</label>
    <input type="text" id="fmEmail" maxlength="120" autocomplete="email" placeholder="예: name@example.com">
    <div class="modal-error" id="fmErr"></div>
    <button class="btn" id="fmSubmit">등록하기</button>
    <div class="foot-note"><b>이메일 주소를 올바르게 입력하지 않으면 비밀번호를 잃어버렸을 때 찾기 어렵습니다.</b>
      비밀번호 찾기는 ID · CLAN · 이메일 주소 세 가지가 모두 맞아야 진행됩니다.</div>`, true);
  const go = () => doForcedEmail();
  document.getElementById('fmSubmit').addEventListener('click', go);
  document.getElementById('fmEmail').addEventListener('keydown', e => {
    if (e.key === 'Enter') go();
  });
}

async function doForcedEmail() {
  const email = document.getElementById('fmEmail').value.trim();
  const err = document.getElementById('fmErr');
  err.textContent = '';
  try {
    const d = await apiPost('/api/account', { action: 'setEmail', email });
    me = { ...me, email: d.email, mustSetEmail: false };
    closeModal();
    showToast('이메일 주소를 등록했습니다.');
    await refreshAll();
  } catch (e) { err.textContent = e.message; }
}

async function doLogout() {
  try { await apiPost('/api/account', { action: 'logout' }); } catch { /* noop */ }
  // 표만 버리고 아이디는 남겨둔다. 다음에 로그인 창을 열면 채워져 있다.
  clearLogin();
  authToken = null;
  me = null;
  accounts = [];
  acctLogs = [];
  myRoom = null;
  roomMsgs = [];
  renderAuthBar();
  renderAll();
  showToast('로그아웃되었습니다.');
}

function showSignupModal() {
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>회원가입</h3>
    <label>ID *</label><input type="text" id="suId" maxlength="40" autocomplete="username" placeholder="예: SNC_NewName">
    <label>CLAN *</label><input type="text" id="suClan" maxlength="20" autocomplete="off" placeholder="예: SNC">
    <label>이메일 주소 *</label><input type="text" id="suEmail" maxlength="120" autocomplete="email" placeholder="예: name@example.com">
    <div class="modal-error" id="suErr"></div>
    <button class="btn" id="suSubmit">가입 신청</button>
    <div class="foot-note">운영진이 승인하면 계정이 만들어집니다 · 초기 비밀번호는 1234입니다 ·
      이메일은 비밀번호를 잊었을 때 본인 확인에 씁니다.</div>`);
  document.getElementById('suSubmit').addEventListener('click', doSignup);
}

async function doSignup() {
  const id = document.getElementById('suId').value.trim();
  const clan = document.getElementById('suClan').value.trim();
  const email = document.getElementById('suEmail').value.trim();
  const err = document.getElementById('suErr');
  err.textContent = '';
  if (!id || !clan || !email) { err.textContent = '세 항목을 모두 입력해주세요.'; return; }
  try {
    await apiPost('/api/account', { action: 'signup', id, clan, email });
    closeModal();
    showToast('가입 신청을 보냈습니다. 승인을 기다려주세요.');
    await refreshAll();
  } catch (e) { err.textContent = e.message; }
}

/* 비밀번호 찾기는 두 단계다. 본인 확인이 끝나야 새 비밀번호를 정하는 창이 뜬다. */

function showFindPwModal() {
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>비밀번호 찾기</h3>
    <div class="foot-note" style="margin-top:0;">ID · CLAN · 이메일 주소가 모두 맞아야
      다음 단계로 넘어갑니다.</div>
    <label>ID</label><input type="text" id="fpId" maxlength="40" autocomplete="username">
    <label>CLAN</label><input type="text" id="fpClan" maxlength="20" autocomplete="off">
    <label>이메일 주소</label><input type="text" id="fpEmail" maxlength="120" autocomplete="email">
    <div class="modal-error" id="fpErr"></div>
    <button class="btn" id="fpSubmit">다음</button>
    <div class="foot-note">비밀번호를 찾지 못할 경우 운영진에게 문의하세요.</div>`);
  document.getElementById('fpSubmit').addEventListener('click', doCheckIdentity);
  document.getElementById('fpEmail').addEventListener('keydown', e => {
    if (e.key === 'Enter') doCheckIdentity();
  });
}

async function doCheckIdentity() {
  const id = document.getElementById('fpId').value.trim();
  const clan = document.getElementById('fpClan').value.trim();
  const email = document.getElementById('fpEmail').value.trim();
  const err = document.getElementById('fpErr');
  err.textContent = '';
  if (!id || !clan || !email) { err.textContent = '세 항목을 모두 입력해주세요.'; return; }
  try {
    const d = await apiPost('/api/account', { action: 'checkId', id, clan, email });
    showNewPwModal({ id, clan, email, handle: d.handle });
  } catch (e) { err.textContent = e.message; }
}

function showNewPwModal(who) {
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>새 비밀번호 설정</h3>
    <div class="foot-note" style="margin-top:0;">본인 확인이 끝났습니다 ·
      <b>${esc(who.handle)}</b> 계정의 새 비밀번호를 정해주세요.</div>
    <label>새 비밀번호 (4자 이상)</label>
    <input type="password" id="npPw1" autocomplete="new-password">
    <label>새 비밀번호 확인</label>
    <input type="password" id="npPw2" autocomplete="new-password">
    <div class="modal-error" id="npErr"></div>
    <button class="btn" id="npSubmit">비밀번호 재설정</button>`);
  document.getElementById('npSubmit').addEventListener('click', () => doResetPw(who));
  document.getElementById('npPw2').addEventListener('keydown', e => {
    if (e.key === 'Enter') doResetPw(who);
  });
}

async function doResetPw(who) {
  const p1 = document.getElementById('npPw1').value;
  const p2 = document.getElementById('npPw2').value;
  const err = document.getElementById('npErr');
  err.textContent = '';
  if (p1 !== p2) { err.textContent = '새 비밀번호가 서로 일치하지 않습니다.'; return; }
  try {
    await apiPost('/api/account', {
      action: 'resetPw', id: who.id, clan: who.clan, email: who.email, password: p1,
    });
    closeModal();
    showToast('비밀번호를 바꿨습니다. 새 비밀번호로 로그인해주세요.');
  } catch (e) { err.textContent = e.message; }
}

function showChangePasswordModal() {
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>비밀번호 변경</h3>
    <label>새 비밀번호 (4자 이상)</label><input type="password" id="cpNew1" autocomplete="new-password">
    <label>새 비밀번호 확인</label><input type="password" id="cpNew2" autocomplete="new-password">
    <div class="modal-error" id="cpErr"></div>
    <button class="btn" id="cpSubmit">변경하기</button>`);
  document.getElementById('cpSubmit').addEventListener('click', doChangePassword);
}

async function doChangePassword() {
  const n1 = document.getElementById('cpNew1').value;
  const n2 = document.getElementById('cpNew2').value;
  const err = document.getElementById('cpErr');
  if (n1 !== n2) { err.textContent = '새 비밀번호가 서로 일치하지 않습니다.'; return; }
  try {
    await apiPost('/api/account', { action: 'changePw', password: n1 });
    closeModal();
    showToast('비밀번호가 변경되었습니다.');
  } catch (e) { err.textContent = e.message; }
}

/* ---------- 계정 권한 · 로그 ---------- */

/**
 * 권한 칸.
 * 웹마스터는 관리자와 웹마스터 사이만 바꿀 수 있다. 리더가 걸린 자리는
 * 주는 것도 거두는 것도 리더의 몫이라, 웹마스터에게는 이름표만 보여준다.
 */
function roleCell(a) {
  const canPick = isAdmin();
  if (!canPick) {
    return `<span class="role-tag ${esc(a.role)}">${esc(ROLE_LABEL[a.role] || ROLE_LABEL.member)}</span>`;
  }
  const options = Object.keys(ROLE_LABEL);
  return `<select class="role-select" data-role="${esc(a.handle)}">${
    options.map(r => `<option value="${r}"${r === a.role ? ' selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')
  }</select>`;
}

/** 칸 머리를 누르면 그 순서로 줄을 세운다. key 가 없으면 받아온 차례(아이디순) 그대로. */
let roleSort = { key: null, dir: 1 };

const ROLE_COL = {
  handle: { label: 'ID',     first:  1 },   // 글자는 ㄱ→ㅎ 부터
  clan:   { label: 'Clan',   first:  1 },
  email:  { label: '이메일',  first:  1 },
  record: { label: '전적',    first: -1 },   // 숫자는 큰 것부터
  role:   { label: '권한',    first: -1 },   // 권한은 리더부터
};

/** 줄 세울 때 쓰는 값. 비어 있으면 null — 방향과 상관없이 뒤로 보낸다. */
function roleSortValue(a, key) {
  switch (key) {
    case 'handle': return a.handle.toLowerCase();
    case 'clan':   return (a.clan || '').trim().toLowerCase() || null;
    case 'email':  return (a.email || '').trim().toLowerCase() || null;
    case 'record': { const p = findPlayer(a.handle); return p ? p.point : null; }
    case 'role':   return ROLE_RANK[a.role] || 0;
    default:       return null;
  }
}

/** 머리줄에 지금 무엇으로 세웠는지 표시한다. */
function renderRoleHead() {
  document.querySelectorAll('#roleTable th[data-role-sort]').forEach(th => {
    const key = th.dataset.roleSort;
    const col = ROLE_COL[key];
    if (!col) return;
    const on = roleSort.key === key;
    th.classList.toggle('sorted', on);
    th.innerHTML = esc(col.label) + (on ? `<span class="sort-ar">${roleSort.dir > 0 ? '▲' : '▼'}</span>` : '');
    th.title = on ? '다시 누르면 반대로 세웁니다' : `${col.label}순으로 줄 세우기`;
  });
}

/** 자기 계정은 지울 수 없고, 리더 계정은 리더만 지울 수 있다 (서버도 같이 막는다) */
function canDelete(a) {
  if (me && me.handle === a.handle) return false;
  if (a.role === 'master' && !isAdmin()) return false;
  return true;
}

/** 회원 정보(명단)와 계정 권한을 한 표에서 다룬다 */
/* ---------- 기본 출석 시간대(고정 출석) ---------- */

/**
 * 누구에게 걸려 있는지 그대로 보여준다. 숨기지 않는다.
 *
 * 오늘 칸에 '자동 출석'과 '직접 출석'을 가려 적는다. 걸어놨는데
 * '직접 출석'이면 본인이 그날 손으로 고쳤다는 뜻이고, 그건 걸어둔
 * 쪽이 알아야 할 일이다.
 */
/**
 * 오늘 칸이 어떻게 채워졌는지 한마디로.
 *
 * '자동으로 넣어봤다'는 기록만으로는 모자란다 — 본인이 먼저 체크해 둔
 * 날에도 그 기록은 남기 때문이다. 오늘 실제로 들어가 있는 칸이 기본값과
 * 같고, 우리가 넣은 날일 때만 '자동 출석'이라 적는다.
 */
function defToday(d) {
  if (d.todaySlot == null) return '<span class="hint">없음</span>';
  if (d.filledToday && d.todaySlot === d.slot) return '<span class="win-txt">자동 출석</span>';
  return `<span class="hint">직접 출석 · ${slotLabel(Number(d.todaySlot))}</span>`;
}

function renderDefSlots() {
  const box = document.getElementById('defSlotList');
  if (!box) return;

  // 회원은 적는 것이 아니라 고른다 — 아이디를 한 글자 틀리면 '명단에 없는
  // 선수입니다' 만 돌아오고, 대소문자까지 맞춰 적어야 했다.
  // 이미 걸려 있는 사람도 목록에 둔다. 다시 걸면 시간대만 바뀐다.
  const who = document.getElementById('defSlotId');
  if (who) {
    const list = (accounts.length ? accounts : players)
      .map(a => ({ handle: a.handle, clan: a.clan || '' }))
      .sort((x, y) => x.handle.localeCompare(y.handle));
    const keep = who.value;
    who.innerHTML = '<option value="">회원 고르기…</option>'
      + list.map(a => `<option value="${esc(a.handle)}">${esc(a.handle)}`
        + `${a.clan ? ` · ${esc(a.clan)}` : ''}</option>`).join('');
    if (keep && list.some(a => a.handle === keep)) who.value = keep;
  }

  // 출석 화면을 아직 안 열었으면 playSlots 가 비어 있다. 그때도 고를 수
  // 있도록 같은 칸을 여기서 한 벌 들고 있는다 (api/attendance.js 의 SLOTS).
  const slots = playSlots.length ? playSlots : [6, 7, 8, 9, 10, 11, 12, 1, 0, -1];
  const pick = document.getElementById('defSlotPick');
  if (pick && pick.options.length !== slots.length) {
    const keep = pick.value;
    pick.innerHTML = slots.map(sl => `<option value="${sl}">${slotLabel(sl)}</option>`).join('');
    pick.value = keep && slots.includes(Number(keep)) ? keep : '10';
  }

  if (!defSlots.length) {
    box.innerHTML = '<div class="log-empty">걸려 있는 회원이 없습니다.</div>';
    return;
  }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>ID</th><th>기본 시간대</th><th>오늘</th><th>걸어둔 사람</th><th>관리</th></tr></thead>
    <tbody>${defSlots.map(d => `<tr>
      <td><span class="who-id" data-pcard="${esc(d.handle)}" role="button" tabindex="0">${esc(d.handle)}</span></td>
      <td><b>${slotLabel(Number(d.slot))}</b></td>
      <td>${defToday(d)}</td>
      <td class="hint">${esc(d.by || '-')}${d.ts ? ' · ' + formatDateTime(Number(d.ts)).slice(0, 10) : ''}</td>
      <td><button class="btn-mini btn-del" data-defoff="${esc(d.handle)}">해제</button></td>
    </tr>`).join('')}</tbody></table></div>`;
}

/** 걸거나 푼다 */
async function setDefSlot(handle, slot) {
  try {
    const d = await apiPost('/api/attendance', { action: 'setDefault', handle, slot });
    await loadAccounts();
    renderDefSlots();
    if (slot === null) {
      showToast(`${d.handle} 님의 기본 출석을 해제했습니다.`);
    } else {
      showToast(`${d.handle} 님 기본 출석 ${slotLabel(Number(slot))}`
        + (d.appliedToday ? ' · 오늘 치도 바로 넣었습니다.' : ' · 오늘은 이미 체크가 있어 그대로 둡니다.'));
      await loadAttendance();
      renderChecklists();
    }
  } catch (e) { showToast(e.message); }
}

function initDefSlots() {
  const add = document.getElementById('defSlotAdd');
  if (add) add.addEventListener('click', () => {
    const idEl = document.getElementById('defSlotId');
    const pick = document.getElementById('defSlotPick');
    const handle = (idEl.value || '').trim();
    if (!handle) return showToast('회원을 골라주세요.');
    setDefSlot(handle, Number(pick.value));
    idEl.value = '';
  });
  const list = document.getElementById('defSlotList');
  if (list) list.addEventListener('click', (e) => {
    const off = e.target.closest('[data-defoff]');
    if (off) setDefSlot(off.dataset.defoff, null);
  });
}

function renderAccounts() {
  const tbody = document.querySelector('#roleTable tbody');
  const note = document.getElementById('roleNote');
  const count = document.getElementById('memberCount');
  if (!tbody || !note) return;

  note.innerHTML = '회원 정보를 추가·수정·삭제하고 권한을 정합니다 · 한 일은 아래 계정 로그에 남습니다'
    + (isAdmin()
      ? ' · <b>권한을 바꾸는 것은 리더·웹마스터만 할 수 있습니다.</b>'
      : ' · 권한 바꾸기는 리더·웹마스터의 몫이라 여기서는 이름표만 보입니다.');

  const search = document.getElementById('roleSearch');
  const query = search ? search.value.trim().toLowerCase() : '';
  const list = accounts.filter(a =>
    !query || a.handle.toLowerCase().includes(query) || (a.clan || '').toLowerCase().includes(query));

  // 세운 값이 같으면 아이디순 — 받아온 차례와 같아 눈에 익다
  if (roleSort.key && ROLE_COL[roleSort.key]) {
    const key = roleSort.key;
    const dir = roleSort.dir;
    list.sort((x, y) => {
      const vx = roleSortValue(x, key);
      const vy = roleSortValue(y, key);
      // 비어 있는 칸(이메일 없음·명단에 없음)은 오름이든 내림이든 뒤에 둔다
      if (vx === null && vy !== null) return 1;
      if (vy === null && vx !== null) return -1;
      if (vx !== null && vx !== vy) {
        const c = typeof vx === 'string' ? vx.localeCompare(vy) : (vx < vy ? -1 : 1);
        return dir * c;
      }
      return x.handle.toLowerCase().localeCompare(y.handle.toLowerCase());
    });
  }
  renderRoleHead();

  const pages = Math.max(1, Math.ceil(list.length / ADMIN_PER_PAGE));
  rolePage = Math.min(Math.max(1, rolePage), pages);
  const from = (rolePage - 1) * ADMIN_PER_PAGE;
  const shown = list.slice(from, from + ADMIN_PER_PAGE);

  tbody.innerHTML = shown.map(a => {
    // 전적은 진행 중인 달의 명단(players)에서 가져온다
    const p = findPlayer(a.handle);
    return `<tr>
    <td>${esc(a.handle)}</td>
    <td class="clan-tag">${esc(a.clan || '-')}</td>
    <td class="acct-email">${esc(a.email || '-')}</td>
    <td class="acct-record">${p ? `${p.point}점 · ${p.wins}승 ${p.losses}패` : '-'}</td>
    <td>${roleCell(a)}</td>
    <td><span class="acct-actions">
      <button class="btn-mini btn-edit" data-aedit="${esc(a.handle)}">수정</button>
      ${canDelete(a) ? `<button class="btn-mini btn-reject" data-adel="${esc(a.handle)}">삭제</button>` : ''}
    </span></td>
  </tr>`;
  }).join('') || `<tr><td colspan="6" class="log-empty">${query ? '검색 결과 없음' : '등록된 회원이 없습니다.'}</td></tr>`;

  renderPager('rolePager', 'rpage', list.length, pages, rolePage, from, shown.length, '명');

  if (count) {
    count.textContent = query
      ? `${accounts.length}명 중 ${list.length}명 찾음`
      : `등록된 회원 ${accounts.length}명`;
  }
}

/* 계정 정보는 선수 명단과 같은 것이므로 /api/player 를 그대로 쓴다.
   여기서 한 일도 audit_log 에 남아 아래 '계정 로그'에 그대로 나온다. */

function showAcctAddModal() {
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>계정 추가</h3>
    <label>ID *</label>
    <input type="text" id="aaId" maxlength="40" autocomplete="off" placeholder="예: SNC_NewName">
    <label>CLAN</label>
    <input type="text" id="aaClan" maxlength="20" autocomplete="off" placeholder="비워두면 ID 앞부분을 씁니다">
    <label>이메일 주소</label>
    <input type="text" id="aaEmail" maxlength="120" autocomplete="off" placeholder="예: name@example.com">
    <div class="foot-note" style="margin-top:8px;">승인 절차 없이 바로 명단에 들어갑니다 ·
      초기 비밀번호는 1234이고, 본인이 처음 로그인할 때 바꾸게 됩니다.</div>
    <div class="modal-error" id="aaErr"></div>
    <button class="btn" id="aaSubmit">추가하기</button>
    <button class="btn-ghost" style="width:100%;margin-top:8px;" onclick="closeModal()">취소</button>`);
  const err = document.getElementById('aaErr');
  document.getElementById('aaSubmit').addEventListener('click', async () => {
    const handle = document.getElementById('aaId').value.trim();
    const clan = document.getElementById('aaClan').value.trim();
    const email = document.getElementById('aaEmail').value.trim();
    err.textContent = '';
    if (!handle) { err.textContent = 'ID를 입력해주세요.'; return; }
    try {
      await apiPost('/api/player', { action: 'create', handle, clan, email });
      closeModal();
      await refreshAll();
      showToast(`${handle} 계정을 추가했습니다.`);
    } catch (e) { err.textContent = e.message; }
  });
}

function showAcctEditModal(handle) {
  const a = accounts.find(x => x.handle === handle);
  if (!a) return;
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>계정 정보 수정</h3>
    <label>ID</label>
    <input type="text" id="aeId" maxlength="40" autocomplete="off" value="${esc(a.handle)}">
    <label>CLAN</label>
    <input type="text" id="aeClan" maxlength="20" autocomplete="off" value="${esc(a.clan || '')}">
    <label>이메일 주소</label>
    <input type="text" id="aeEmail" maxlength="120" autocomplete="off" value="${esc(a.email || '')}">
    <div class="foot-note" style="margin-top:8px;">ID를 바꾸면 경기 기록·출석 기록에 남은 이름도 함께 바뀝니다 ·
      점수와 전적은 그대로입니다 · 이메일을 비우면 지워집니다.</div>
    <div class="modal-error" id="aeErr"></div>
    <button class="btn" id="aeSubmit">저장</button>
    <button class="btn-ghost" style="width:100%;margin-top:8px;" onclick="closeModal()">취소</button>`);
  const err = document.getElementById('aeErr');
  document.getElementById('aeSubmit').addEventListener('click', async () => {
    const newHandle = document.getElementById('aeId').value.trim();
    const clan = document.getElementById('aeClan').value.trim();
    const email = document.getElementById('aeEmail').value.trim();
    err.textContent = '';
    if (!newHandle) { err.textContent = 'ID를 입력해주세요.'; return; }
    try {
      const d = await apiPost('/api/player', { action: 'update', handle, newHandle, clan, email });
      closeModal();
      // 내 계정을 고쳤다면 화면이 들고 있는 내 정보도 따라가야 한다
      if (me && me.handle === handle) {
        me = { ...me, handle: newHandle, clan, email: email || null, mustSetEmail: !email };
        renderAuthBar();
      }
      await refreshAll();
      showToast(d.matchesUpdated
        ? `수정했습니다. 경기 기록 ${d.matchesUpdated}건의 이름도 함께 바꿨습니다.`
        : '수정했습니다.');
    } catch (e) { err.textContent = e.message; }
  });
}

async function removeAccount(handle) {
  if (!confirm(`'${handle}' 계정을 삭제할까요?\n\n로그인할 수 없게 되고 랭킹에서도 사라집니다. 지난 경기 기록은 그대로 남습니다.`)) return;
  try {
    await apiPost('/api/player', { action: 'remove', handle });
    await refreshAll();
    showToast(`${handle} 계정을 삭제했습니다.`);
  } catch (e) { showToast(e.message); }
}

const ACCT_ACTION_LABEL = {
  approve_add: '가입 승인',
  approve_remove: '삭제 승인',
  reject_request: '요청 거절',
  create_player: '계정 추가',
  update_player: '계정 수정',
  remove_player: '계정 삭제',
  restore_player: '계정 되살림',
  set_role: '권한 변경',
  set_default_slot: '기본 출석',
  void_match: '기록 취소',
  restore_match: '취소 되돌림',
  host_void: '뽑기 무효',
  host_clear: '뽑기 기록 전체 삭제',
};

/* ---------- 관리자 표 쪽 넘김 ---------- */

const ADMIN_PER_PAGE = 10;
let rolePage = 1;
let logPage = 1;
let tmPage = 1;

/**
 * 쪽 넘김 줄 하나를 그린다. 기록·자료실이 쓰는 것과 같은 모양이고,
 * 어느 표의 것인지는 data-<key> 로 가른다.
 */
function renderPager(boxId, key, total, pages, cur, from, shown, unit) {
  const box = document.getElementById(boxId);
  if (!box) return;
  if (pages <= 1) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';

  const nums = pageNumbers(cur, pages).map(n =>
    n === '…'
      ? '<span class="pg-gap">…</span>'
      : `<button type="button" class="pg${n === cur ? ' on' : ''}" data-${key}="${n}"
           ${n === cur ? 'aria-current="page"' : ''}>${n}</button>`
  ).join('');

  box.innerHTML =
    `<span class="pager-info">전체 ${total}${unit} 중 ${from + 1}–${from + shown}번째</span>`
    + '<div class="pager-nav">'
    + `<button type="button" class="pg" data-${key}="${cur - 1}"
         ${cur === 1 ? 'disabled' : ''} aria-label="이전 쪽">‹</button>`
    + nums
    + `<button type="button" class="pg" data-${key}="${cur + 1}"
         ${cur === pages ? 'disabled' : ''} aria-label="다음 쪽">›</button>`
    + '</div>';
}

/** 쪽 단추를 눌렀을 때 해당 쪽으로 옮기고 다시 그린다. */
function bindPager(boxId, key, set, redraw) {
  const box = document.getElementById(boxId);
  if (!box) return;
  box.addEventListener('click', (e) => {
    const btn = e.target.closest(`[data-${key}]`);
    if (!btn || btn.disabled) return;
    const n = Number(btn.dataset[key]);
    if (!n) return;
    set(n);
    redraw();
  });
}

/* ---------- 팀 편성하기 (리더 전용) ---------- */

/** api/account.js 의 TEAM_OPTIONS 와 같아야 한다. 서버가 준 값으로 덮인다. */
let teamOptions = {
  grade:    ['A', 'B', 'C', 'D', 'E'],
  attend:   ['0%~20%', '20%~40%', '40%~60%', '60%~80%', '80%~100%'],
  playtime: ['8~9시', '9~10시', '10~11시', '11~12시', '가끔 접속'],
  position: ['호스트', '베스트', '백업', '센서'],
};
const TEAM_FIELDS = [
  ['grade', '등급'], ['attend', '참석률'],
  ['playtime', '접속시간'], ['position', '포지션'],
];
/** 등급을 숫자로. A 가 가장 세다. 양 팀의 힘 합계를 맞추는 데 쓴다. */
const GRADE_POWER = { A: 5, B: 4, C: 3, D: 2, E: 1 };

let tmOut = new Set();      // 참가에서 뺀 사람 (기본은 모두 참가)
let tmTeams = null;         // 마지막으로 짠 결과 (팀들의 배열)
let tmCount = 2;            // 몇 팀으로 나눌지 (2~10)
const TM_MAX_TEAMS = 10;
let tmSort = { key: 'handle', dir: 1 };

/**
 * 줄 세울 때 쓰는 값.
 * 등급 같은 항목은 글자 순이 아니라 고르는 칸에 적힌 순서를 따른다 —
 * 접속시간을 글자 순으로 세우면 10~11시가 8~9시보다 앞에 온다.
 * 아직 안 고른 사람은 어느 쪽으로 세우든 늘 뒤로 보낸다.
 */
function tmSortValue(a, key) {
  if (key === 'in') return tmOut.has(a.handle) ? 1 : 0;
  if (key === 'handle') return a.handle.toLowerCase();
  const opts = teamOptions[key] || [];
  const i = opts.indexOf(a[key]);
  return i < 0 ? Infinity : i;
}

function tmList() {
  const q = (document.getElementById('tmSearch') || {}).value || '';
  const query = q.trim().toLowerCase();
  const rows = accounts.filter(a =>
    !query || a.handle.toLowerCase().includes(query) || (a.clan || '').toLowerCase().includes(query));

  const { key, dir } = tmSort;
  return rows.slice().sort((x, y) => {
    const vx = tmSortValue(x, key), vy = tmSortValue(y, key);
    // 안 고른 사람은 오름이든 내림이든 뒤에 둔다
    if (vx === Infinity && vy !== Infinity) return 1;
    if (vy === Infinity && vx !== Infinity) return -1;
    if (vx < vy) return -dir;
    if (vx > vy) return dir;
    return x.handle.localeCompare(y.handle);   // 같으면 아이디 순
  });
}

/** 머리줄에 지금 무엇으로 세웠는지 표시한다. */
function renderTmHead() {
  document.querySelectorAll('#tmTable th[data-tm-sort]').forEach(th => {
    const on = th.dataset.tmSort === tmSort.key;
    th.classList.toggle('sorted', on);
    const label = th.textContent.replace(/[▲▼]\s*$/, '').trim();
    th.innerHTML = esc(label) + (on ? `<span class="sort-ar">${tmSort.dir > 0 ? '▲' : '▼'}</span>` : '');
  });
}

function renderTeamPanel() {
  const panel = document.getElementById('teamPanel');
  if (!panel) return;
  // 리더가 아니면 판 자체를 보여주지 않는다
  panel.style.display = isAdmin() ? '' : 'none';
  if (!isAdmin()) return;

  const tbody = document.querySelector('#tmTable tbody');
  if (!tbody) return;

  const list = tmList();
  const pages = Math.max(1, Math.ceil(list.length / ADMIN_PER_PAGE));
  tmPage = Math.min(Math.max(1, tmPage), pages);
  const from = (tmPage - 1) * ADMIN_PER_PAGE;
  const shown = list.slice(from, from + ADMIN_PER_PAGE);

  const sel = (a, field) => {
    const opts = teamOptions[field] || [];
    return `<select data-tm-field="${field}" data-tm-who="${esc(a.handle)}">`
      + `<option value="">-</option>`
      + opts.map(o => `<option value="${esc(o)}"${a[field] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')
      + '</select>';
  };

  tbody.innerHTML = shown.map(a => `<tr class="${tmOut.has(a.handle) ? 'off' : ''}">
    <td class="tm-ck"><input type="checkbox" data-tm-in="${esc(a.handle)}"
        ${tmOut.has(a.handle) ? '' : 'checked'} aria-label="${esc(a.handle)} 참가"></td>
    <td>${esc(a.handle)}</td>
    <td>${sel(a, 'grade')}</td>
    <td>${sel(a, 'attend')}</td>
    <td>${sel(a, 'playtime')}</td>
    <td>${sel(a, 'position')}</td>
  </tr>`).join('') || '<tr><td colspan="6" class="log-empty">회원이 없습니다.</td></tr>';

  renderTmHead();
  renderPager('tmPager', 'tpage', list.length, pages, tmPage, from, shown.length, '명');

  const n = accounts.filter(a => !tmOut.has(a.handle)).length;
  const cnt = document.getElementById('tmCount');
  if (cnt) cnt.textContent = `참가 ${n}명`;

  // 참가한 사람보다 많은 팀은 만들 수 없다
  const maxTeams = Math.min(TM_MAX_TEAMS, Math.max(2, n));
  if (tmCount > maxTeams) tmCount = maxTeams;
  const cntSel = document.getElementById('tmCountSel');
  if (cntSel) {
    cntSel.innerHTML = Array.from({ length: maxTeams - 1 }, (_, i) => i + 2)
      .map(v => `<option value="${v}"${v === tmCount ? ' selected' : ''}>${v}팀</option>`).join('');
    cntSel.disabled = n < 2;
  }

  const make = document.getElementById('tmMake');
  if (make) make.disabled = n < 2;
  const note = document.getElementById('tmNote');
  if (note) {
    note.textContent = n < 2
      ? '팀을 짜려면 두 명 이상 참가해야 합니다.'
      : `참가 ${n}명을 ${tmCount}팀으로 · ${tmSizes(n, tmCount).join(' : ')} 로 나눕니다 ·
         등급 · 참석률 · 접속시간 · 포지션이 고르게 나뉘도록 여러 번 돌려 가장 고른 것을 고릅니다.`;
  }
  if (tmTeams) renderTeamResult();
}

/**
 * 얼마나 치우쳤는지 매긴 점수. 낮을수록 고르다.
 *
 * 등급은 세기를 뜻하므로 사람 수뿐 아니라 힘의 합계도 본다 — A 하나와
 * E 하나를 맞바꾸면 수는 같아도 팀 세기는 크게 달라진다.
 * 호스트는 양 팀에 하나씩 있어야 게임이 서므로 무겁게 본다.
 */
function tmScore(teams) {
  const spread = (nums) => Math.max(...nums) - Math.min(...nums);
  let bad = 0;

  bad += spread(teams.map(t => t.reduce((s, p) => s + (GRADE_POWER[p.grade] || 0), 0))) * 6;

  for (const [field] of TEAM_FIELDS) {
    for (const opt of (teamOptions[field] || [])) {
      const w = field === 'grade' ? 3 : (opt === '호스트' ? 5 : 1);
      bad += spread(teams.map(t => t.filter(p => p[field] === opt).length)) * w;
    }
  }
  return bad;
}

/** 사람 수를 팀 수로 최대한 고르게 쪼갠다. 25명 · 4팀 → 7,6,6,6 */
function tmSizes(total, n) {
  const base = Math.floor(total / n);
  const extra = total % n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * 무작위로 나눈 뒤 가장 고른 것을 고른다.
 *
 * 규칙을 하나씩 맞춰 나가는 방법도 있지만, 네 가지를 한꺼번에 맞추려면
 * 규칙끼리 서로 부딪친다. 여러 번 던져 가장 나은 것을 집는 편이 결과도
 * 낫고 읽기도 쉽다. 스물몇 명이면 눈 깜짝할 새에 끝난다.
 */
function tmSplit(players, n) {
  const TRIES = 600;
  const sizes = tmSizes(players.length, n);
  let best = null, bestScore = Infinity;

  for (let t = 0; t < TRIES; t++) {
    const pool = players.slice();
    for (let i = pool.length - 1; i > 0; i--) {          // 피셔–예이츠
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const teams = [];
    let at = 0;
    for (const size of sizes) { teams.push(pool.slice(at, at + size)); at += size; }

    const sc = tmScore(teams);
    if (sc < bestScore) { bestScore = sc; best = teams; }
    if (sc === 0) break;                                  // 더 고를 것이 없다
  }
  return { teams: best, score: bestScore };
}

function makeTeams() {
  const joined = accounts.filter(a => !tmOut.has(a.handle));
  const n = Math.min(tmCount, joined.length);
  if (joined.length < 2 || n < 2) return;
  tmTeams = tmSplit(joined, n);
  renderTeamResult();
  showToast(`${joined.length}명을 ${n}팀으로 · `
    + tmTeams.teams.map(t => t.length).join(' : ') + ' 로 나눴습니다.');
}

/** A팀 · B팀 … J팀. 열 팀까지 글자로 가른다 — 색으로는 못 가른다. */
function tmTeamName(i) { return String.fromCharCode(65 + i) + '팀'; }

function renderTeamResult() {
  const box = document.getElementById('tmResult');
  if (!box || !tmTeams) return;
  const teams = tmTeams.teams;

  const one = (team, i) => {
    const pow = team.reduce((s, p) => s + (GRADE_POWER[p.grade] || 0), 0);
    return `<div class="tm-team">
      <div class="tm-team-h">
        <span class="tm-team-badge">${tmTeamName(i)}</span>
        <span class="tm-team-n">${team.length}명 · 세기 ${pow}</span>
      </div>
      <div class="tm-list">${team.map(p => `<div class="tm-p">
        <span class="id">${esc(p.handle)}</span>
        ${p.grade ? `<span class="g">${esc(p.grade)}</span>` : ''}
        ${p.position ? `<span class="g${p.position === '호스트' ? ' host' : ''}">${esc(p.position)}</span>` : ''}
        <span class="meta">${esc([p.playtime, p.attend && '참석 ' + p.attend].filter(Boolean).join(' · '))}</span>
      </div>`).join('')}</div>
    </div>`;
  };

  // 어느 항목이 몇 대 몇으로 나뉘었는지 그대로 보여준다 — 믿고 쓰려면 보여야 한다
  const rows = TEAM_FIELDS.map(([field, label]) => {
    const parts = (teamOptions[field] || []).map(opt => {
      const per = teams.map(t => t.filter(p => p[field] === opt).length);
      return per.some(Boolean) ? `<span>${esc(opt)} ${per.join(':')}</span>` : '';
    }).filter(Boolean).join(' · ');
    return parts ? `<div class="tm-bal-row"><b>${label}</b>${parts}</div>` : '';
  }).join('');

  const order = teams.map((_, i) => tmTeamName(i)).join(' : ');
  box.innerHTML = `<div class="tm-teams">${teams.map(one).join('')}</div>`
    + `<div class="tm-balance">
         <div class="tm-bal-h">팀마다 어떻게 나뉘었나 (${esc(order)})</div>${rows}
       </div>`;
}

async function setTeamField(handle, field, value) {
  const a = accounts.find(x => x.handle === handle);
  if (a) a[field] = value;          // 먼저 화면에 반영한다
  try {
    await apiPost('/api/account', { action: 'setTeamInfo', handle, field, value });
  } catch (e) {
    showToast(e.message);
    await loadAccounts();
    renderTeamPanel();
  }
}

function initAdminPagers() {
  bindPager('rolePager', 'rpage', n => { rolePage = n; }, renderAccounts);
  bindPager('acctLogPager', 'lpage', n => { logPage = n; }, renderAcctLogs);

  // 잘못 지운 계정을 로그 줄에서 바로 되살린다. 줄은 쪽을 넘길 때마다 새로
  // 그려지므로 표 바깥에서 한 번만 받는다.
  const logTable = document.querySelector('#acctLogTable');
  if (logTable) logTable.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-undo]');
    if (!btn || btn.disabled) return;
    const handle = btn.dataset.undo;
    if (!confirm(`${handle} 계정을 되살립니다.\n\n`
      + `· CLAN·이메일은 삭제 기록에서 가져옵니다\n`
      + `· 이번 달 성적은 경기 기록에서 다시 계산합니다\n`
      + `· 비밀번호는 임시 비밀번호(${TEMP_PW})로 시작합니다\n\n계속할까요?`)) return;
    btn.disabled = true;
    try {
      const r = await apiPost('/api/player', { action: 'restore', handle });
      await refreshAll();
      const p = r.player || {};
      showToast(`${handle} 되살렸습니다 · ${p.point}점 ${p.wins}승 ${p.losses}패`);
    } catch (err) {
      btn.disabled = false;
      showToast('되살리기 실패: ' + err.message);
    }
  });
  bindPager('tmPager', 'tpage', n => { tmPage = n; }, renderTeamPanel);

  const search = document.getElementById('tmSearch');
  if (search) search.addEventListener('input', () => { tmPage = 1; renderTeamPanel(); });

  const tbody = document.querySelector('#tmTable tbody');
  if (tbody) {
    tbody.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-tm-field]');
      if (sel) { setTeamField(sel.dataset.tmWho, sel.dataset.tmField, sel.value); return; }
      const ck = e.target.closest('[data-tm-in]');
      if (ck) {
        if (ck.checked) tmOut.delete(ck.dataset.tmIn); else tmOut.add(ck.dataset.tmIn);
        renderTeamPanel();
      }
    });
  }
  const head = document.querySelector('#tmTable thead');
  if (head) head.addEventListener('click', (e) => {
    const th = e.target.closest('[data-tm-sort]');
    if (!th) return;
    const key = th.dataset.tmSort;
    // 같은 칸을 다시 누르면 방향만 뒤집는다
    tmSort = (tmSort.key === key) ? { key, dir: -tmSort.dir } : { key, dir: 1 };
    tmPage = 1;
    renderTeamPanel();
  });

  const all = document.getElementById('tmAll');
  if (all) all.addEventListener('click', () => { tmOut.clear(); renderTeamPanel(); });
  const none = document.getElementById('tmNone');
  if (none) none.addEventListener('click', () => {
    tmOut = new Set(accounts.map(a => a.handle));
    renderTeamPanel();
  });
  const cntSel = document.getElementById('tmCountSel');
  if (cntSel) cntSel.addEventListener('change', () => {
    tmCount = Number(cntSel.value) || 2;
    renderTeamPanel();
  });

  const make = document.getElementById('tmMake');
  if (make) make.addEventListener('click', makeTeams);
}

function renderAcctLogs() {
  const tbody = document.querySelector('#acctLogTable tbody');
  const empty = document.getElementById('acctLogEmpty');
  if (!tbody || !empty) return;

  empty.style.display = acctLogs.length ? 'none' : 'block';

  const pages = Math.max(1, Math.ceil(acctLogs.length / ADMIN_PER_PAGE));
  logPage = Math.min(Math.max(1, logPage), pages);
  const from = (logPage - 1) * ADMIN_PER_PAGE;
  const shown = acctLogs.slice(from, from + ADMIN_PER_PAGE);

  tbody.innerHTML = shown.map(l => {
    const d = l.detail || {};
    let target = d.handle || d.to || d.target || '-';
    let extra = '';
    let back = '';
    if (l.action === 'void_match' || l.action === 'restore_match') {
      // 표에 붙는 #번호가 아니라 경기 일시로 가리킨다. 번호는 보는 달에 따라
      // 달라지지만 일시는 어디서 봐도 같은 경기를 가리킨다.
      target = d.ts ? formatDateTime(Number(d.ts)) + ' 경기' : '경기 기록';
      const w = (d.winners || []).join(', ');
      const lo = (d.losers || []).join(', ');
      extra = ` (승 ${w || '-'} / 패 ${lo || '-'})` + (d.reason ? ` · ${d.reason}` : '');
    } else if (l.action === 'host_void') {
      // 지운 판은 없어졌으므로 '언제 뽑은 판' 인지로 가리킨다. 번호(#id)는
      // 그 판이 사라진 뒤에는 아무것도 가리키지 못한다.
      target = d.ts ? formatDateTime(Number(d.ts)) + ' 뽑기' : '뽑기';
      const hs = (d.hosts || []).join(', ');
      extra = hs ? ` (호스트였던 사람 ${hs})` : '';
    } else if (l.action === 'host_clear') {
      target = `${d.removed != null ? d.removed + '건' : '전체'}`;
      extra = d.withResult ? ` (결과를 올린 판 ${d.withResult}건 포함)` : '';
    } else if (l.action === 'set_default_slot') {
      extra = d.slot === null || d.slot === undefined
        ? ' (해제)'
        : ` (${slotLabel(Number(d.slot))})`;
    } else if (l.action === 'set_role' && d.from) {
      extra = ` (${ROLE_LABEL[d.from] || d.from} → ${ROLE_LABEL[d.to] || d.to})`;
    } else if (l.action === 'update_player') {
      const parts = [];
      if (d.from && d.to && d.from !== d.to) parts.push(`${d.from} → ${d.to}`);
      if (d.clan) parts.push(`CLAN ${d.clan}`);
      if ('email' in d) parts.push(`이메일 ${d.email || '삭제'}`);
      if (parts.length) extra = ` (${parts.join(' · ')})`;
    } else if (l.action === 'create_player' && d.clan) {
      extra = ` (${d.clan}${d.email ? ' · ' + d.email : ''})`;
    } else if (l.action === 'remove_player') {
      // 잘못 지웠을 때 여기만 보고 되살릴 수 있어야 한다.
      // CLAN 은 다시 만들 때 그대로 넣어야 하는 값이고, 전적은 재계산이
      // 제대로 됐는지 맞춰보는 기준이 된다.
      const parts = [];
      if (d.clan) parts.push(`CLAN ${d.clan}`);
      if (d.point != null) parts.push(`${d.point}점 ${d.wins || 0}승 ${d.losses || 0}패`);
      if (parts.length) extra = ` (${parts.join(' · ')})`;
      // 이미 명단에 있으면 되살릴 것이 없다
      if (d.handle && !players.some(p => p.handle.toLowerCase() === String(d.handle).toLowerCase())) {
        back = `<button type="button" class="btn-mini acct-undo" data-undo="${esc(d.handle)}">되살리기</button>`;
      }
    } else if (l.action === 'restore_player') {
      const parts = [];
      if (d.clan) parts.push(`CLAN ${d.clan}`);
      if (d.point != null) parts.push(`${d.point}점 ${d.wins || 0}승 ${d.losses || 0}패`);
      if (parts.length) extra = ` (${parts.join(' · ')})`;
    }
    return `<tr>
      <td class="h-inline" data-l="일시">${formatDateTime(l.ts)}</td>
      <td class="h-inline" data-l="내용">${esc(ACCT_ACTION_LABEL[l.action] || l.action)}</td>
      <td class="h-inline" data-l="대상">${esc(target)}${esc(extra)}${back}</td>
      <td class="h-by-cell" data-l="처리자">${esc(l.by || '-')}</td>
    </tr>`;
  }).join('');

  renderPager('acctLogPager', 'lpage', acctLogs.length, pages, logPage, from, shown.length, '건');
}

async function setRole(handle, role) {
  try {
    await apiPost('/api/account', { action: 'setRole', handle, role });
    await loadAccounts();
    renderAccounts();
    renderAcctLogs();
    // 내 권한을 스스로 내렸다면 화면도 따라가야 한다
    if (me && me.handle === handle) { me = { ...me, role }; renderAuthBar(); }
    showToast(`${handle} → ${ROLE_LABEL[role]}`);
  } catch (e) {
    showToast(e.message);
    renderAccounts();
  }
}

function initAccountEvents() {
  const search = document.getElementById('roleSearch');
  // 검색어를 바꾸면 첫 쪽부터 — 3쪽에 서 있다가 검색하면 빈 화면이 뜬다
  if (search) search.addEventListener('input', () => { rolePage = 1; renderAccounts(); });

  // 칸 머리 — 처음 누르면 그 칸에 어울리는 쪽(글자는 ㄱ부터, 숫자·권한은 큰 것부터),
  // 다시 누르면 반대
  document.querySelectorAll('#roleTable th[data-role-sort]').forEach(th => {
    const key = th.dataset.roleSort;
    if (!ROLE_COL[key]) return;
    th.addEventListener('click', () => {
      roleSort = roleSort.key === key
        ? { key, dir: -roleSort.dir }
        : { key, dir: ROLE_COL[key].first };
      rolePage = 1;               // 순서가 바뀌면 첫 쪽부터 본다
      renderAccounts();
    });
  });

  const table = document.getElementById('roleTable');
  if (table) {
    table.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-role]');
      if (sel) setRole(sel.dataset.role, sel.value);
    });
    table.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.aedit) showAcctEditModal(btn.dataset.aedit);
      if (btn.dataset.adel) removeAccount(btn.dataset.adel);
    });
  }

  const add = document.getElementById('acctAddBtn');
  if (add) add.addEventListener('click', showAcctAddModal);
}

/* ---------- 런쳐 ---------- */

/**
 * 게임 실행.
 * 웹 페이지는 남의 프로그램을 마음대로 켤 수 없다. 할 수 있는 것은 운영체제에
 * 등록된 주소로 넘겨주는 일뿐이다. r6clan:// 는 public/r6clan.reg 로 각자
 * 컴퓨터에 한 번 등록해두는 약속이고, 등록해두지 않았으면 아무 일도
 * 일어나지 않는다 — 그래서 주소 복사는 어느 쪽이든 늘 해준다.
 */
const GAME_PROTOCOL = 'r6clan://';
/** 방장이 이만큼 전에 켰으면 이미 자리를 잡았다고 본다 */
const HOST_SETTLED_MS = 15000;

/**
 * 접속 주소를 복사하고, 등록해둔 사람은 게임까지 띄운다.
 * 주소 뒤에 create/join 을 붙여 어디로 갈지 알려준다 — 자동 진입판을 깔아둔
 * 사람은 이것을 보고 CREATE GAME 이나 JOIN GAME 까지 알아서 들어간다.
 * 기본판은 이 꼬리표를 무시하고 게임만 켠다.
 */
/** 26.131.188.239 처럼 생겼는가. 아니면 게임에 넘길 값이 아니다. */
function looksLikeAddress(v) {
  return /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d{1,5})?$/.test(String(v || '').trim());
}

function launchGame(address, mode) {
  /*
   * 주소 없이 조인하면 게임은 켜지되 아무 데도 못 붙는다.
   *
   * 어느 회원의 런쳐 기록에 `RUN = -client / 2346` 이 남아 있었다. 주소
   * 자리에 빗금 하나가 들어간 것인데, 게임은 그것을 주소로 알고 켜져서
   * 영영 붙지 못하는 화면에 서 있었다. 사이트가 빈 주소를 그대로 넘긴
   * 탓이다. 켜기 전에 주소부터 본다.
   *
   * 눌린 순간의 방 상태에서 다시 읽는다 — 버튼을 그릴 때의 값을 들고
   * 있으면, 그리고 나서 방장이 주소를 정한 경우 옛 값(없음)이 넘어간다.
   */
  const here0 = myRoomData();
  if (mode === 'join') {
    const fresh = here0 && here0.address ? here0.address : address;
    if (!looksLikeAddress(fresh)) {
      showToast('방장 접속 주소가 아직 없습니다 · 방장이 실행하기를 누른 뒤에 조인해주세요.');
      loadRooms().then(renderLauncher).catch(() => {});
      return;
    }
    address = fresh;
  }

  // 참가자는 켜자마자 방장을 두드리므로, 방장 게임이 아직 뜨는 중이면
  // 헛걸음이 된다. 그래서 런쳐가 몇 초 기다렸다 켠다. 다만 방장이 켠 지
  // 한참 지난 뒤에 조인하기를 누른 사람은 기다릴 이유가 없다 —
  // 그때는 주소에 now 를 끼워 보내 그 기다림을 건너뛴다.
  const here = myRoomData();
  const settled = mode === 'join' && here && here.startedAt
    && (Date.now() - here.startedAt > HOST_SETTLED_MS);

  const url = mode === 'create'
    ? GAME_PROTOCOL + 'create'
    : GAME_PROTOCOL + 'join' + (settled ? '/now' : '') + (address ? '/' + address : '');

  /*
   * 게임부터 켠다.
   *
   * 예전에는 주소를 복사하고 기록을 남긴 뒤에야 게임을 불렀다. 그런데
   * 크롬은 창이 맨 앞에 있지 않으면 clipboard.writeText 가 끝나지도
   * 실패하지도 않고 그대로 매달린다. 카운트다운 3초 사이에 다른 창을
   * 보고 있었다면 — 방 창을 뒤에 두고 있는 참가자는 늘 그렇다 — 복사를
   * 기다리다 게임을 영영 못 켰다. 화면은 멀쩡한데 아무 일도 일어나지
   * 않던 것이 이것이다.
   *
   * 복사도 기록도 있으면 좋은 것이지, 게임보다 먼저일 수는 없다.
   */
  startPlaying();
  try { window.location.href = url; } catch { /* 프로토콜이 없으면 조용히 끝난다 */ }

  // 주소는 뒤따라 복사한다. 기다리지 않으므로 매달려도 게임에는 지장이 없다.
  if (address) { try { copyText(address).catch(() => {}); } catch { /* noop */ } }

  // 누가 눌렀는지 남긴다. 프로토콜이 등록돼 있지 않으면 브라우저가 아무
  // 일도 하지 않고 조용히 끝나는데, 그때도 이 기록이 있어야 누구 컴퓨터가
  // 문제인지 가릴 수 있다. 게임이 뜨면서 창이 뒤로 밀려도 끝까지 가도록
  // keepalive 로 던지고, 응답은 기다리지 않는다.
  try {
    fetch('/api/room', {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ action: 'report', event: mode, address }),
    }).catch(() => {});
  } catch { /* noop */ }

  showToast(mode === 'create'
    ? '게임을 켭니다 · 로비에서 사람들을 기다려주세요.'
    : (address
      ? `게임을 켭니다 · ${address} 로 붙습니다 (주소는 복사해뒀습니다)`
      : '게임을 켭니다 · 방장 주소가 없어 자동으로 붙지 못할 수 있습니다.'));
}

/** 클립보드. 막혀 있으면 옛 방식으로 한 번 더 시도한다. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* 권한이 없거나 오래된 브라우저 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch { return false; }
}

const ROOM_CAPACITY = 16;
let capacityMin = 2;
let maxTitle = 24;
let waiting = [];
let lobbyMsgs = [];

/** 이 방의 정원. 방장이 따로 정하지 않았으면 기본값. */
function capOf(r) { return r && r.cap ? r.cap : ROOM_CAPACITY; }

/* ---------- 출발 카운트다운 ---------- */

/** 3초를 세고 START. 방장이 누른 시각(startedAt)을 기준으로 삼는다. */
const CD_MS = 3000;
let cdTimer = null;
let cdLast = null;
let cdPlayedAt = 0;   // 이미 보여준 startedAt — 같은 출발을 두 번 세지 않는다

/**
 * 방장이 누른 시각에 맞춰 센다.
 * 늦게 알아챈 사람은 남은 숫자부터 보게 되지만, START 는 모두에게 같은 순간에 뜬다.
 * 화면을 누르면 건너뛴다.
 */
function playCountdown(startedAt, onGo) {
  const box = document.getElementById('countdown');
  const n = document.getElementById('countdownN');
  if (!box || !n) { if (onGo) onGo(); return; }

  cdPlayedAt = startedAt;
  clearInterval(cdTimer);
  cdLast = null;
  box.classList.add('show');

  const paint = (text, go) => {
    if (cdLast === text) return;
    cdLast = text;
    n.textContent = text;
    n.classList.toggle('go', go);
    // 같은 자리에서 애니메이션을 다시 태우려면 한 번 끊어줘야 한다
    n.style.animation = 'none';
    void n.offsetWidth;
    n.style.animation = '';
  };

  const finish = () => {
    clearInterval(cdTimer);
    cdTimer = null;
    box.classList.remove('show');
    if (onGo) onGo();
  };

  const tick = () => {
    const left = Math.ceil((startedAt + CD_MS - Date.now()) / 1000);
    if (left > 0) {
      paint(String(Math.min(left, CD_MS / 1000)), false);
    } else {
      paint('START', true);
      clearInterval(cdTimer);
      cdTimer = setTimeout(finish, 900);
    }
  };

  // 초가 바뀌는 순간을 놓치지 않도록 촘촘히 본다
  tick();
  cdTimer = setInterval(tick, 150);

  box.onclick = finish;
}

/** 방장이 이름을 붙이지 않았으면 "N번방". */
function roomName(r) { return r && r.title ? r.title : `${r ? r.room : ''}번방`; }

/**
 * 회선 상태를 다섯 칸으로. 빠를수록 많이 차고 색이 밝다.
 * 값이 없으면(방금 들어왔거나 소식이 끊겼으면) 빈 칸만 보여준다.
 */
/**
 * 회선 상태를 다섯 칸으로.
 *
 * 서버를 거치지 않는 파일까지의 왕복이라 웹에서 흔히 보는 값이 나온다.
 * 같은 나라 안이면 수십 ms, 휴대폰이라도 100~200ms 안쪽이 보통이다.
 */
function pingBars(ms) {
  let on = 0, tone = 'g';
  if (ms == null)     { on = 0; tone = ''; }
  else if (ms < 100)  { on = 5; tone = 'g'; }
  else if (ms < 200)  { on = 4; tone = 'g'; }
  else if (ms < 400)  { on = 3; tone = 'o'; }
  else if (ms < 800)  { on = 2; tone = 'o'; }
  else                { on = 1; tone = 'r'; }
  const bars = [1, 2, 3, 4, 5]
    .map(i => `<i class="${i <= on ? 'on' : ''}"></i>`).join('');
  const tip = ms == null
    ? '아직 재지 못했습니다'
    : `회선 왕복 ${ms}ms · 게임 안에서 서로에게 가는 핑은 아닙니다`;
  return `<span class="ping ${tone}" title="${tip}">${bars}</span>`
    + `<span class="ping-ms">${ms == null ? '—' : ms + 'ms'}</span>`;
}

function myRoomData() {
  return myRoom ? rooms.find(r => r.room === myRoom) || null : null;
}

/**
 * 방을 따로 띄운 창.
 *
 * 방 안에서 이야기를 나누는 동안에도 순위를 보고 리폿을 쓸 수 있어야 해서,
 * 방은 같은 페이지를 ?room=N 으로 다시 열어 따로 둔다. 그 창에서는 방만
 * 보이고 나머지 메뉴는 접는다.
 *
 * 두 창이 같은 방을 동시에 그리면 카운트다운이 두 번 돌고 게임도 두 번
 * 켜진다. 그래서 방 창은 살아있다는 표시를 남기고, 바닥 창은 그 표시가
 * 싱싱하면 방 화면 대신 "다른 창에 있습니다" 안내만 내놓는다.
 */
const POPUP_KEY = 'r6-room-win';
const POPUP_FRESH_MS = 8000;
/**
 * 이 창이 몇 번 방인가.
 *
 * 주소는 `/#room=4` 를 쓴다. `?room=4` 로 열면 브라우저가 방마다 다른
 * 주소로 보아 300KB 짜리 페이지를 방 번호마다 새로 받아온다. 井 뒤는
 * 주소의 일부가 아니라, 런쳐를 보던 그 페이지를 그대로 다시 쓴다.
 * 예전 주소로 열어둔 창도 있으니 둘 다 읽는다.
 */
const roomParam =
  Number(new URLSearchParams(location.hash.replace(/^#/, '')).get('room')) ||
  Number(new URLSearchParams(location.search).get('room')) || 0;
const isRoomWindow = roomParam > 0;
let roomWin = null;

/** 방 창이 방에 못 들어갔을 때 그 자리에 남기는 안내. */
/**
 * 방 창 제목에 안 읽은 대화 수를 적는다.
 *
 * 방은 따로 떠 있고 사람들은 ALT+TAB 으로 오간다. 순위를 보는 동안 방에서
 * 누가 불러도 알 길이 없어, 게임 시작을 놓치는 일이 생겼다. 창 제목에
 * 숫자를 얹으면 작업표시줄과 ALT+TAB 미리보기에 그대로 나온다.
 *
 * 창을 보고 있을 때는 세지 않는다 — 눈앞에 있는 것을 안 읽었다고 할 수 없다.
 */
let seenMsgId = 0;
let unreadMsgs = 0;

function roomWindowTitle() {
  const here = myRoomData();
  const name = here ? roomName(here) : `${roomParam}번방`;
  document.title = (unreadMsgs ? `(${unreadMsgs}) ` : '') + `${name} · RAINBOWSIX RANK`;
}

/** 새 대화를 세어 제목에 반영한다. 방 창에서만 돈다. */
function countUnread() {
  if (!isRoomWindow) return;
  const mine = me ? me.handle : null;
  let last = seenMsgId;
  let added = 0;
  for (const m of roomMsgs) {
    if (m.id <= seenMsgId) continue;
    if (m.id > last) last = m.id;
    if (!m.handle || m.handle === mine) continue;   // 시스템 알림과 내 말은 뺀다
    added += 1;
  }
  seenMsgId = last;
  if (document.hasFocus()) unreadMsgs = 0;
  else unreadMsgs += added;
  roomWindowTitle();
}

/** 창을 다시 보면 숫자를 지운다. */
function initUnreadWatch() {
  if (!isRoomWindow) return;
  const clear = () => { unreadMsgs = 0; roomWindowTitle(); };
  window.addEventListener('focus', clear);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) clear(); });
}

/** 들어가는 중 안내를 걷는다. */
function hideRoomLoad() {
  const el = document.getElementById('roomLoad');
  if (el) el.style.display = 'none';
}

function showRoomFail(msg) {
  hideRoomLoad();
  const box = document.getElementById('roomFail');
  const t = document.getElementById('roomFailText');
  if (t) t.textContent = msg;
  // 인라인 style 이 시트를 이기므로 여기서 직접 켠다
  if (box) box.style.display = 'flex';
  clearRoomWindow();   // 바닥 창이 이 창을 기다리지 않도록
}

/**
 * 방 창이 살아있다는 표시.
 *
 * 시각만 적던 것을 방 이름과 인원까지 함께 적는다. 바닥 창은 런쳐 탭을
 * 보고 있을 때만 방 목록을 받아오므로, 순위나 리폿을 보는 동안에는 방이
 * 어떻게 돌아가는지 알 길이 없었다. 방 창이 스스로 적어두면 바닥 창은
 * 서버를 한 번도 더 두드리지 않고 머리글 표시를 최신으로 지킬 수 있다.
 */
function markRoomWindow() {
  const here = myRoomData();
  try {
    localStorage.setItem(POPUP_KEY, JSON.stringify({
      t: Date.now(),
      room: here ? here.room : roomParam,
      name: here ? roomName(here) : `${roomParam}번방`,
      n: here ? here.members.length : 0,
    }));
  } catch { /* noop */ }
}

/** 방 창이 적어둔 것. 싱싱하지 않으면 없는 셈 친다. */
function roomWindowInfo() {
  try {
    const raw = localStorage.getItem(POPUP_KEY);
    if (!raw) return null;
    // 예전 판은 시각 하나만 적어두었다
    const d = raw.charAt(0) === '{' ? JSON.parse(raw) : { t: Number(raw) };
    if (!d || !(Date.now() - Number(d.t) < POPUP_FRESH_MS)) return null;
    return d;
  } catch { return null; }
}

function clearRoomWindow() {
  try { localStorage.removeItem(POPUP_KEY); } catch { /* noop */ }
}

/** 바닥 창에서: 방을 띄운 창이 아직 살아 있는가 */
function roomWindowAlive() {
  if (isRoomWindow) return false;
  if (roomWin && !roomWin.closed) return true;
  return !!roomWindowInfo();
}

function isHost(r) {
  return !!(r && me && r.host === me.handle);
}

/**
 * 공인 IP 방식을 화면에 내놓을지.
 *
 * 지금은 Radmin 하나로만 간다. 공유기를 열 수 있는 집이 드물어 모두에게
 * 시킬 수가 없었다. 코드는 그대로 두고 화면에서만 접어둔다 — 나중에
 * 되살릴 일이 있으면 이 한 줄만 true 로 바꾸면 된다.
 */
const SHOW_CONN_MODE = false;

/** 화면이 따라야 할 방식. 접어둔 동안에는 무조건 Radmin 이다. */
function shownMode() { return SHOW_CONN_MODE ? connMode : 'radmin'; }

/**
 * 지금 쓰는 방식에 해당하는 것만 남긴다.
 *
 * 두 방식의 안내가 한 화면에 섞여 있으면 무엇을 해야 하는지 알 수 없다.
 * data-mode 가 붙은 것은 그 방식일 때만 보여주고, 안 붙은 것은 늘 보여준다.
 */
function applyConnMode() {
  const mode = shownMode();
  document.querySelectorAll('#tab-launcher [data-mode]').forEach(el => {
    el.style.display = (el.dataset.mode === mode) ? '' : 'none';
  });

  const sub = document.getElementById('dlSub');
  if (sub) {
    sub.innerHTML = mode === 'radmin'
      ? '※ <b>r6setup.bat 은 처음 한 번만</b> 실행하면 그 다음부터는 방에 들어가 버튼만 누르면 됩니다.'
      : '※ <b>①~③ 은 모두</b> 하고, <b>＋ 는 방장을 할 사람만</b> 하면 됩니다 ·'
        + ' 최초 1회만 실행하면 그 다음부터는 게임만 접속하시면 됩니다.';
  }
}

/** Radmin 네트워크 안내. 비밀번호는 로그인한 사람에게만 보인다. */
function renderVpnBar() {
  const bar = document.getElementById('vpnBar');
  // Radmin 방식을 쓰는 사람에게만 보여준다. 공인 IP 로 바로 붙는 사람에게는
  // 켤 일이 없는 프로그램 안내가 남아 있으면 헷갈린다.
  if (bar) bar.style.display = (shownMode() === 'radmin') ? 'block' : 'none';
  const name = document.getElementById('vpnName');
  const wrap = document.getElementById('vpnPwWrap');
  const pw = document.getElementById('vpnPw');
  if (name) name.textContent = vpn.network;
  if (wrap) wrap.style.display = vpn.password ? 'flex' : 'none';  // 로그인해야 온다
  if (pw) pw.textContent = vpn.password || '';
}

/**
 * 방장이 막 실행했다면 방에 있는 사람도 함께 세고, START 에 게임이 켜진다.
 * 런쳐를 보고 있을 때만 움직인다 — 다른 페이지를 읽고 있는데 게임이
 * 튀어나오면 놀랄 일이다. 그런 사람은 조인하기로 들어오면 된다.
 */
function maybePlayRoomCountdown() {
  const r = myRoomData();
  if (!r || !r.running || !r.startedAt) return;
  if (r.startedAt === cdPlayedAt) return;                 // 이미 본 출발
  if (Date.now() - r.startedAt > CD_MS + 2000) {          // 지나간 출발
    cdPlayedAt = r.startedAt;
    return;
  }
  if (roomWindowAlive()) return;                          // 방 창이 대신 센다
  const panel = document.getElementById('tab-launcher');
  if (!panel || !panel.classList.contains('active')) return;
  playCountdown(r.startedAt, () => launchGame(r.address, 'join'));
}

/** 내 Radmin 주소 — 로그인한 사람에게만 보인다 */
/** 지금 방식으로 사람들이 나에게 찾아올 주소 */
function myConnAddress() {
  return shownMode() === 'radmin' ? savedAddress : publicIp;
}

function renderMyIp() {
  const bar = document.getElementById('myIpBar');
  const val = document.getElementById('myIpValue');
  const btn = document.getElementById('myIpEdit');
  const kind = document.getElementById('myIpKind');
  const note = document.getElementById('myIpNote');
  if (!bar || !val || !btn) return;

  const mode = shownMode();
  const on = isLoggedIn();
  bar.style.display = on ? 'flex' : 'none';
  if (note) note.style.display = on ? 'block' : 'none';
  const addr = myConnAddress();
  val.textContent = addr || '아직 없음';
  // 방식을 고를 게 없으면 버튼은 주소를 적는 일만 한다
  btn.textContent = SHOW_CONN_MODE ? '방식 바꾸기' : (addr ? '주소 수정' : '주소 적기');
  if (kind) {
    kind.textContent = mode === 'radmin' ? '' : '공인 IP · 자동';
    kind.style.display = kind.textContent ? '' : 'none';   // 빈 칩이 남지 않게
  }

  if (!note) return;
  note.classList.toggle('warn', mode === 'auto' && !publicIpUsable);
  note.classList.remove('must');
  if (mode === 'radmin') {
    note.textContent = addr
      ? '방장이 되면 사람들이 이 주소로 들어옵니다.'
      : '방장을 하려면 접속 주소를 적어주세요.';
  } else if (!publicIpUsable) {
    note.textContent = '이 회선은 밖에서 찾아올 수 없는 주소입니다 · 방장을 하려면 주소를 직접 적어주세요.';
  } else {
    note.textContent = '적을 것이 없습니다 · 방장을 하려면 공유기에 UDP 2346 을 열어두세요.';
  }
}

/**
 * 서로를 어떻게 찾을지 고르는 창.
 *
 * 공인 IP 는 사이트가 알아서 읽으므로 적을 것이 없고 설치할 것도 없다.
 * 다만 방장을 하려면 공유기에 문이 열려 있어야 하고, 통신사가 공인 IP 를
 * 주지 않는 회선은 방장을 할 수 없다. 그때 Radmin 을 쓴다.
 */
function showIpModal() {
  // 방식을 접어둔 동안에는 주소만 받는다. 고를 것이 하나뿐인데 고르라고
  // 두 칸을 늘어놓으면 무엇을 하는 창인지 알기 어렵다.
  if (!SHOW_CONN_MODE) { showRadminModal(); return; }

  const auto = connMode === 'auto';
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>접속 방식</h3>
    <div class="foot-note" style="margin-top:0;">방장이 되었을 때 사람들이
      나를 어떻게 찾아올지 고릅니다. 참가만 할 때는 상관없습니다.</div>

    <label class="pick-row${auto ? '' : ' on'}" id="pickRadmin">
      <input type="radio" name="connMode" value="radmin" ${auto ? '' : 'checked'}>
      <span class="pick-body">
        <b>Radmin VPN <span class="pick-tag">기본</span></b>
        <em>Radmin 을 켜고 그 안의 주소로 붙습니다 · 공유기를 손대지 않아도 됩니다</em>
      </span>
    </label>

    <label class="pick-row${auto ? ' on' : ''}" id="pickAuto">
      <input type="radio" name="connMode" value="auto" ${auto ? 'checked' : ''}>
      <span class="pick-body">
        <b>공인 IP · 자동</b>
        <em>Radmin 없이 곧장 붙습니다 · 사이트가 읽은 주소
          ${publicIp ? `<code>${esc(publicIp)}</code>` : '(아직 못 읽음)'}
          ${publicIp && !publicIpUsable
            ? '<br><b class="warn">이 회선은 밖에서 찾아올 수 없어 방장을 할 수 없습니다.</b>'
            : '<br><b>공유기에 UDP 2346 을 열어둔 사람만</b> 고르세요 (r6upnp.bat).'}</em>
      </span>
    </label>

    <div id="radminBox" style="display:${auto ? 'none' : 'block'};">
      <label>Radmin 창에 보이는 내 주소</label>
      <input type="text" id="ipValue" maxlength="21" autocomplete="off"
             placeholder="예: 26.131.188.239" value="${esc(savedAddress || '')}">
    </div>

    <div class="modal-error" id="ipErr"></div>
    <button class="btn" id="ipSubmit">저장</button>`);

  const box = document.getElementById('radminBox');
  document.querySelectorAll('input[name="connMode"]').forEach(el => {
    el.addEventListener('change', () => {
      const radmin = el.value === 'radmin' && el.checked;
      box.style.display = radmin ? 'block' : 'none';
      document.getElementById('pickAuto').classList.toggle('on', !radmin);
      document.getElementById('pickRadmin').classList.toggle('on', radmin);
      if (radmin) document.getElementById('ipValue').focus();
    });
  });

  const go = () => saveMyIp();
  document.getElementById('ipSubmit').addEventListener('click', go);
  document.getElementById('ipValue').addEventListener('keydown', e => {
    if (e.key === 'Enter') go();
  });
}

/** Radmin 주소만 받는 창 */
function showRadminModal() {
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>내 접속 주소</h3>
    <div class="foot-note" style="margin-top:0;">방장이 되었을 때 사람들이 찾아올
      <b>주소</b>를 적어주세요. 한 번만 적어두면 됩니다.</div>
    <label>내 주소</label>
    <input type="text" id="ipValue" maxlength="21" autocomplete="off"
           placeholder="예: 123.45.67.89" value="${esc(savedAddress || '')}">
    <div class="modal-error" id="ipErr"></div>
    <button class="btn" id="ipSubmit">저장</button>
    <div class="foot-note">방장이 되면 사람들이 이 주소로 찾아 들어옵니다 ·
      컴퓨터나 접속 방식을 바꾸면 주소가 달라질 수 있습니다.</div>`);
  const go = () => saveMyIp();
  document.getElementById('ipSubmit').addEventListener('click', go);
  const input = document.getElementById('ipValue');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  input.focus();
}

async function saveMyIp() {
  const picked = document.querySelector('input[name="connMode"]:checked');
  // 방식을 접어둔 동안 저장하는 것은 언제나 Radmin 이다
  const mode = SHOW_CONN_MODE ? (picked ? picked.value : 'auto') : 'radmin';
  const input = document.getElementById('ipValue');
  const err = document.getElementById('ipErr');
  if (err) err.textContent = '';
  try {
    const d = await apiPost('/api/room', {
      action: 'setIp', mode, address: input ? input.value.trim() : '',
    });
    savedAddress = d.address || null;
    connMode = mode;
    closeModal();
    renderLauncher();
    showToast(mode === 'radmin'
      ? `접속 주소 ${savedAddress} 로 저장했습니다.`
      : '공인 IP 로 접속합니다. 적을 것이 없습니다.');
  } catch (e) {
    if (err) err.textContent = e.message;
  }
}

function renderLauncher() {
  applyConnMode();
  renderVpnBar();
  renderMyIp();
  const gate = document.getElementById('lcGate');
  const grid = document.getElementById('lcRooms');
  const view = document.getElementById('lcRoom');
  if (!gate || !grid || !view) return;

  const here = myRoomData();
  // 방이 다른 창에 떠 있으면 여기서는 그리지 않는다. 같은 방을 두 번 그리면
  // 카운트다운도 두 번 돌아 게임이 두 번 켜진다.
  const elsewhere = !!here && roomWindowAlive();
  gate.style.display = isLoggedIn() ? 'none' : 'block';
  grid.style.display = isLoggedIn() && !here ? 'block' : 'none';
  view.style.display = here && !elsewhere ? 'block' : 'none';
  renderAwayBar(elsewhere ? here : null);

  if (isLoggedIn() && !here) { renderRoomGrid(); renderWaiting(); renderLobbyChat(); }
  if (here && !elsewhere) renderRoomView(here);
}

/** 방 목록 옆에 지금 런쳐를 보고 있는 사람들. 방에 들어간 사람은 빠진다. */
function renderWaiting() {
  const box = document.getElementById('waitList');
  const n = document.getElementById('waitCount');
  if (!box) return;
  if (n) n.textContent = String(waiting.length);
  box.innerHTML = waiting.length
    ? waiting.map(w => {
        const h = typeof w === 'string' ? w : w.handle;
        const rtt = typeof w === 'string' ? null : w.rtt;
        return `<div class="wait-row${me && h === me.handle ? ' me' : ''}">
          <span class="seat-id">${esc(h)}</span>${pingBars(rtt)}
        </div>`;
      }).join('')
    : '<div class="wait-empty">아직 아무도 없습니다.</div>';
}

/**
 * 머리글의 "방으로 돌아가기" 표시.
 *
 * 어느 탭을 보고 있든 눈에 있어야 한다. 예전에는 런쳐 탭에만 안내가 있어,
 * 순위를 보다가 방으로 돌아가려면 런쳐까지 들렀다 가야 했다.
 * 누르면 이미 떠 있는 방 창을 앞으로 가져온다 — 같은 이름으로 열면
 * 브라우저가 새 창을 만들지 않고 그 창을 되돌려준다.
 */
function renderRoomJump() {
  const btn = document.getElementById('roomJump');
  if (!btn) return;
  if (isRoomWindow) { btn.style.display = 'none'; return; }

  // 방 창이 적어둔 것이 늘 더 새롭다. 없으면 마지막으로 받아온 목록을 쓴다.
  const live = roomWindowInfo();
  const here = myRoomData();
  const name = live ? live.name : (here ? roomName(here) : null);
  const n = live ? live.n : (here ? here.members.length : 0);

  btn.style.display = name ? 'inline-flex' : 'none';
  if (!name) return;
  const t = document.getElementById('roomJumpText');
  if (t) t.textContent = n ? `${name} ${n}명` : name;
}

function initRoomJump() {
  const btn = document.getElementById('roomJump');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const live = roomWindowInfo();
    const here = myRoomData();
    const room = live ? live.room : (here ? here.room : 0);
    // 이미 떠 있는 창이면 다시 띄우지 않고 앞으로만 낸다
    if (room) focusRoomWindow(room);
  });
  // 방 창이 표시를 새로 적을 때마다 따라 그린다 — 서버는 건드리지 않는다
  window.addEventListener('storage', (e) => {
    if (e.key === POPUP_KEY) renderRoomJump();
  });
  renderRoomJump();
}

/** 방이 다른 창에 있을 때, 바닥 창에 남겨두는 한 줄. */
function renderAwayBar(r) {
  const bar = document.getElementById('lcAway');
  if (!bar) return;
  bar.style.display = r ? 'flex' : 'none';
  if (!r) return;
  const t = document.getElementById('lcAwayText');
  if (t) t.textContent = `${roomName(r)}에 다른 창으로 들어가 있습니다 · ${r.members.length}명`;
}

function renderRoomGrid() {
  const box = document.getElementById('roomGrid');
  if (!box) return;
  box.innerHTML = rooms.map(r => {
    const cap = capOf(r);
    const full = r.members.length >= cap;
    // 방장을 뺀 나머지를 몇 명만 보여준다. 다 적으면 카드가 넘친다.
    const rest = r.members.slice(1);
    const shown = rest.slice(0, 3).join(', ') + (rest.length > 3 ? ` 외 ${rest.length - 3}명` : '');
    // 인원수에 마우스를 얹거나 누르면 누가 있는지 펼쳐 보여준다
    const who = r.members.length
      ? r.members.map((h, i) => `<span class="who-i">${i === 0 ? '방장' : i + 1}</span>${esc(h)}`)
          .map(x => `<div class="who-row">${x}</div>`).join('')
      : '<div class="who-empty">아직 아무도 없습니다.</div>';
    return `<div class="room-card${r.running ? ' live' : ''}${full ? ' full' : ''}">
      <div class="room-card-h">
        <span class="room-no">${esc(roomName(r))}</span>
        ${r.running ? '<span class="room-live">실행 중</span>' : ''}
        <button type="button" class="room-n" data-who="${r.room}"
                aria-expanded="false">${r.members.length} / ${cap}</button>
        <div class="who-pop" data-whopop="${r.room}" hidden>
          <div class="who-h">${esc(roomName(r))} · ${r.members.length} / ${cap}</div>
          ${who}
        </div>
      </div>
      <div class="room-card-mid">
        <button type="button" class="room-enter" data-enter="${r.room}" ${full ? 'disabled' : ''}>
          ${full ? '정원 마감' : 'JOIN'}
        </button>
      </div>
      <div class="room-card-f">
        <span class="room-host">${r.host
          ? `방장 <b>${esc(r.host)}</b>`
          : '비어 있음 · 먼저 들어가면 방장'}</span>
        <span class="room-seatline">${rest.length ? esc(shown) : ''}</span>
      </div>
    </div>`;
  }).join('');
}

function renderRoomView(r) {
  const host = isHost(r);
  const title = document.getElementById('roomTitle');
  const role = document.getElementById('roomRole');
  const count = document.getElementById('roomCount');
  const run = document.getElementById('roomRun');
  if (title) title.textContent = roomName(r);
  const rename = document.getElementById('roomRename');
  if (rename) rename.style.display = host ? 'inline-flex' : 'none';
  if (role) role.textContent = host ? '방장' : '참가자';
  if (count) count.textContent = `${r.members.length} / ${capOf(r)}`;
  renderCap(r, host);
  if (run) run.textContent = r.running ? '실행 중' : '';

  // 들어온 순서 그대로. 맨 앞이 방장이라 따로 세우고 나머지를 아래에 둔다.
  const detail = r.seats && r.seats.length
    ? r.seats
    : r.members.map(h => ({ handle: h, rtt: null }));
  // HOST 줄에는 번호도 방장 배지도 달지 않는다 — 머리글이 이미 말하고 있고,
  // 좁은 칸에서 그것들이 이름을 밀어내 "L..." 처럼 잘린다.
  const seat = (s, i) => {
    const mine = me && s.handle === me.handle;
    const clickable = host && !mine;
    return `<div class="seat${mine ? ' me' : ''}${clickable ? ' pick' : ''}"
                 data-h="${esc(s.handle)}"${clickable ? ' title="오른쪽 클릭 — 방장 넘기기 · 강퇴"' : ''}>
      ${i === 0 ? '' : `<span class="seat-n">${i + 1}</span>`}
      <span class="seat-id">${esc(s.handle)}</span>
      ${pingBars(s.rtt)}
    </div>`;
  };
  const hostBox = document.getElementById('roomHostSeat');
  if (hostBox) hostBox.innerHTML = detail.length ? seat(detail[0], 0) : '';
  const seats = document.getElementById('roomSeats');
  if (seats) {
    seats.innerHTML = detail.length > 1
      ? detail.slice(1).map((s, i) => seat(s, i + 1)).join('')
      : '<div class="wait-empty">아직 아무도 없습니다.</div>';
  }

  // 명단은 2초마다 다시 그려진다. 열려 있는 메뉴까지 매번 닫아버리면 누를 새가
  // 없다. 그 사람이 방에서 빠졌거나 내가 방장이 아니게 됐을 때만 닫는다.
  const menu = document.getElementById('seatMenu');
  if (menu && !menu.hidden && (!host || !r.members.includes(menu.dataset.handle))) {
    closeSeatMenu();
  }

  const hint = document.getElementById('seatHint');
  if (hint) hint.style.display = (host && r.members.length > 1) ? '' : 'none';

  renderChatLog();

  // 방장이 올린 접속 주소
  const addr = document.getElementById('roomAddr');
  if (addr) {
    addr.style.display = r.address ? 'flex' : 'none';
    const v = document.getElementById('addrValue');
    if (v) v.textContent = r.address || '';
  }

  // 게임이 켜진 뒤. 설치를 마쳤으면 메뉴를 거치지 않고 곧장 로비로 들어간다.
  const steps = document.getElementById('roomSteps');
  if (steps) {
    steps.style.display = r.running ? 'block' : 'none';
    steps.innerHTML = host
      ? `<div class="room-steps-h">게임이 켜지면 — 로비에서 기다리세요</div>
         <ol>
           <li>사람들이 다 들어오면 맵과 인원을 정하고 <kbd>START MISSION</kbd></li>
         </ol>
         <div class="steps-alt">설치를 마쳤으면 <b>메인 메뉴를 거치지 않고 바로 로비</b>로
           들어갑니다. 메인 메뉴에 그냥 서 있다면 위 설치 안내를 다시 확인해주세요.
           <br><b>MULTIPLAYER OPTIONS 의 ANNOUNCE SERVER 는 꺼두세요</b> —
           켜두면 이 방이 모두의 목록에 떠서 런쳐를 거치지 않고도 들어옵니다.</div>`
      : `<div class="room-steps-h">게임이 켜지면 — ${esc(r.host || '방장')} 님 방으로</div>
         <ol>
           <li>자동으로 붙습니다. 로비에 들어가면 방장이 시작할 때까지 기다리세요.</li>
         </ol>
         <div class="steps-alt">${r.address
           ? `혹시 못 붙으면 <kbd>MULTIPLAYER</kbd> › <kbd>MANUAL JOIN</kbd> 에
              <b>${esc(String(r.address).split(':')[0])}</b> · 포트 <b>${esc(String(r.address).split(':')[1] || '2346')}</b> 을 직접 넣으세요
              (조인하기를 누르면 주소가 복사됩니다).`
           : '방장이 아직 접속 주소를 적지 않아 자동으로 붙지 못할 수 있습니다.'}</div>`;
  }

  const actions = document.getElementById('roomActions');
  if (actions) {
    actions.innerHTML = host
      ? `<button class="btn" id="roomStart">${r.running ? '다시 실행' : '실행하기'}</button>
         <button class="btn-ghost" id="roomLeave">나가기</button>`
      : `<button class="btn" id="roomJoin" ${r.running ? '' : 'disabled'}>조인하기</button>
         <button class="btn-ghost" id="roomLeave">나가기</button>`;
    const on = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };
    on('roomStart', startFlow);
    on('roomJoin', () => launchGame(r.address, 'join'));
    on('roomLeave', leaveRoom);
  }

  const note = document.getElementById('roomNote');
  if (note) {
    note.innerHTML = host
      ? '방장 PC 는 한 번 <b>방장 등록하기</b>를 해 두어야 합니다 · 실행하기를 누르면 중계 서버가 이 방으로 맞춰집니다.'
        + ' 방에 있는 모두가 함께 카운트다운을 보고 게임이 켜집니다.'
      : (r.running
        ? '게임이 안 켜졌다면 조인하기를 눌러주세요.'
        : '방장이 실행하기를 누르면 다 같이 카운트다운이 돌고 게임이 켜집니다.');
  }
}

/**
 * 실행하기.
 * 내 주소를 이미 적어두었으면 묻지 않고 바로 간다.
 * 아직 없으면 그때 한 번 받는다 — 사람들이 찾아올 주소이므로 꼭 있어야 한다.
 */
function startFlow() {
  // 접속 주소는 서버가 정한다(중계 서버). 물어볼 것이 없다.
  startRoom('');
}

/** 방장이 자기 Radmin 주소를 적는 창 */
function showStartModal() {
  const here = myRoomData();
  openModal(`
    <button class="modal-x" onclick="closeModal()">✕</button>
    <h3>게임 실행</h3>
    <div class="foot-note" style="margin-top:0;">사람들이 찾아올
      <b>내 접속 주소</b>를 적어주세요. 방이 여러 개 열려 있으면 목록만 보고는
      어느 방인지 가릴 수 없어, 사람들이 이 주소로 곧장 찾아 들어갑니다.</div>
    <label>내 접속 주소</label>
    <input type="text" id="startAddr" maxlength="21" autocomplete="off"
           placeholder="예: 123.45.67.89" value="${esc((here && here.address) || savedAddress || '')}">
    <div class="modal-error" id="startErr"></div>
    <button class="btn" id="startSubmit">실행하기</button>
    <div class="foot-note">한 번 적어두면 다음부터 자동으로 채워집니다.</div>`);
  const go = () => startRoom();
  document.getElementById('startSubmit').addEventListener('click', go);
  document.getElementById('startAddr').addEventListener('keydown', e => {
    if (e.key === 'Enter') go();
  });
}

/** 대화창. 새 말이 없으면 다시 그리지 않는다 (스크롤이 튀지 않도록) */
function renderChatLog() { paintChat('chatLog', roomMsgs, '아직 대화가 없습니다.'); }

/** 대기실 대화. 방에 들어가기 전 화면에만 있다. */
function renderLobbyChat() {
  paintChat('lobbyLog', lobbyMsgs, '먼저 인사를 건네보세요.');
}

/**
 * 대화 목록을 그린다.
 *
 * 2초마다 다시 그리는 자리라, 달라진 게 없으면 손대지 않는다. 매번 새로
 * 그리면 읽던 자리가 맨 아래로 튀고 글자를 끌어 옮기던 것도 풀린다.
 */
function paintChat(id, msgs, empty) {
  const box = document.getElementById(id);
  if (!box) return;
  const last = msgs.length ? msgs[msgs.length - 1].id : 0;
  if (box.dataset.last === String(last) && box.childElementCount) return;
  box.dataset.last = String(last);

  box.innerHTML = msgs.map(m => {
    if (!m.handle) return `<div class="chat-line chat-sys">· ${esc(m.body)}</div>`;
    const mine = me && m.handle === me.handle;
    return `<div class="chat-line">
      <span class="chat-who${mine ? ' me' : ''}">${esc(m.handle)}</span>${esc(m.body)}
      <span class="chat-t">${chatTime(m.ts)}</span>
    </div>`;
  }).join('') || `<div class="chat-line chat-sys">· ${empty}</div>`;
  box.scrollTop = box.scrollHeight;
}

/** 대화 시각. 대기실 대화는 며칠씩 남아 있어서 시각만으로는 언제 말인지 모른다 — 월/일을 붙인다 */
function chatTime(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 방 정원 고르기.
 *
 * 이미 들어와 있는 사람보다 적은 숫자는 아예 목록에서 뺀다 — 고를 수 있게
 * 두고 나서 거절하면, 왜 안 되는지 눌러본 뒤에야 알게 된다.
 */
function renderCap(r, host) {
  const box = document.getElementById('roomCap');
  const sel = document.getElementById('capSelect');
  const note = document.getElementById('capNote');
  if (!box || !sel) return;

  box.style.display = 'flex';
  sel.disabled = !host;
  const cur = capOf(r);
  const floor = Math.max(capacityMin, r.members.length);
  const want = [];
  for (let n = capacityMin; n <= ROOM_CAPACITY; n++) if (n >= floor || n === cur) want.push(n);
  const sig = want.join(',') + '|' + cur;
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.innerHTML = want.map(n =>
      `<option value="${n}"${n === cur ? ' selected' : ''}>${n}명</option>`).join('');
  }
  sel.value = String(cur);
  if (note) {
    note.textContent = host
      ? `${capacityMin}명부터 ${ROOM_CAPACITY}명까지 · 이미 들어온 ${r.members.length}명보다 적게는 줄일 수 없습니다.`
      : '방장이 정한 정원입니다.';
  }
}

async function saveCap(cap) {
  try {
    await apiPost('/api/room', { action: 'setCap', cap });
  } catch (e) { showToast(e.message); }
  await loadRooms();
  renderLauncher();
}

function initCapEvents() {
  const sel = document.getElementById('capSelect');
  if (sel) sel.addEventListener('change', () => saveCap(Number(sel.value)));

  const rename = document.getElementById('roomRename');
  if (rename) rename.addEventListener('click', showTitleModal);
}

/** 방 이름 짓기. 비우고 저장하면 "N번방" 으로 되돌아간다. */
function showTitleModal() {
  const r = myRoomData();
  if (!r) return;
  openModal(`
    <h3>방 이름</h3>
    <label>이름</label>
    <input type="text" id="titleInput" maxlength="${maxTitle}" autocomplete="off"
           placeholder="${r.room}번방" value="${esc(r.title || '')}">
    <div class="modal-error" id="titleErr"></div>
    <button class="btn" id="titleSave">저장</button>
    <div class="foot-note">비워두고 저장하면 <b>${r.room}번방</b> 으로 되돌아갑니다 ·
      ${maxTitle}자까지 지을 수 있습니다.</div>`);
  const input = document.getElementById('titleInput');
  const save = document.getElementById('titleSave');
  const err = document.getElementById('titleErr');
  const go = async () => {
    try {
      await apiPost('/api/room', { action: 'setTitle', title: input ? input.value : '' });
      closeModal();
      await loadRooms();
      renderLauncher();
    } catch (e) { if (err) err.textContent = e.message; else showToast(e.message); }
  };
  if (save) save.addEventListener('click', go);
  if (input) {
    input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    input.focus();
    input.select();
  }
}

/**
 * 방 카드의 인원수 — 얹으면 펴지고 치우면 접힌다.
 * 손가락으로 보는 사람도 있으니 눌러도 열리게 두고, 밖을 누르면 닫는다.
 */
function initWhoEvents() {
  const grid = document.getElementById('roomGrid');
  if (!grid) return;

  const popFor = (btn) => btn.parentElement.querySelector(`[data-whopop="${btn.dataset.who}"]`);
  const closeAll = () => grid.querySelectorAll('[data-whopop]').forEach(p => {
    p.hidden = true;
    const b = p.parentElement.querySelector('[data-who]');
    if (b) b.setAttribute('aria-expanded', 'false');
  });

  grid.addEventListener('pointerover', (e) => {
    const btn = e.target.closest('[data-who]');
    if (!btn) return;
    closeAll();
    const pop = popFor(btn);
    if (pop) { pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); }
  });
  grid.addEventListener('pointerout', (e) => {
    const head = e.target.closest('.room-card-h');
    if (!head) return;
    // 목록 위로 옮겨간 것뿐이면 닫지 않는다
    if (e.relatedTarget && head.contains(e.relatedTarget)) return;
    closeAll();
  });
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-who]');
    if (!btn) return;
    const pop = popFor(btn);
    if (!pop) return;
    const open = !pop.hidden;
    closeAll();
    if (!open) { pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.room-card-h')) closeAll();
  });
}

async function enterRoom(room) {
  if (!isLoggedIn()) { showLoginModal(); return; }
  if (openRoomWindow(room)) return;   // 새 창이 열렸으면 들어가는 일도 그 창이 한다
  try {
    applyRooms(await apiPost('/api/room', { action: 'enter', room }));
    renderLauncher();
  } catch (e) { showToast(e.message); }
}

/**
 * 방을 새 창으로 띄운다.
 *
 * 팝업이 막혀 있으면 열리지 않는다. 그때는 예전처럼 이 자리에서 방을 열어야
 * 하므로 false 를 돌려준다 — 막혔다고 방에 못 들어가면 안 된다.
 */
/**
 * 방 창의 크기와 자리.
 *
 * 방은 크게 띄워두고 ALT+TAB 으로 오가는 것이 실제로 쓰는 방식이라, 작은
 * 창으로 뜨면 매번 늘려야 한다. 처음에는 화면에 맞춰 크게 열고, 그 뒤로는
 * 그 사람이 맞춰둔 크기를 기억했다가 그대로 연다.
 */
const WIN_KEY = 'r6-room-win-size';

function roomWinFeatures() {
  try {
    const saved = JSON.parse(localStorage.getItem(WIN_KEY) || 'null');
    if (saved && saved.w > 480 && saved.h > 360) {
      return `popup=yes,width=${saved.w},height=${saved.h}` +
             `,left=${saved.x},top=${saved.y},menubar=no,toolbar=no,location=no`;
    }
  } catch { /* 처음이거나 저장을 못 쓰는 브라우저 */ }

  // 처음 여는 사람에게는 화면을 넉넉히 쓰게 해준다
  const w = Math.max(900, Math.min(1440, Math.round(screen.availWidth * 0.72)));
  const h = Math.max(700, Math.min(1000, Math.round(screen.availHeight * 0.86)));
  const x = Math.max(0, Math.round((screen.availWidth - w) / 2));
  const y = Math.max(0, Math.round((screen.availHeight - h) / 2));
  return `popup=yes,width=${w},height=${h},left=${x},top=${y}` +
         ',menubar=no,toolbar=no,location=no';
}

/** 방 창이 자기 크기를 적어둔다. 다음에 그대로 열리도록. */
function rememberRoomWinSize() {
  let t = 0;
  const save = () => {
    try {
      localStorage.setItem(WIN_KEY, JSON.stringify({
        w: window.outerWidth, h: window.outerHeight,
        x: window.screenX, y: window.screenY,
      }));
    } catch { /* noop */ }
  };
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(save, 400); });
  window.addEventListener('pagehide', save);
}

function openRoomWindow(room) {
  let w = null;
  try {
    w = window.open(`/#room=${room}`, `r6room${room}`, roomWinFeatures());
  } catch { /* 브라우저가 막았다 */ }
  if (!w) {
    showToast('팝업이 막혀 있어 이 화면에서 방을 엽니다 · 주소창의 팝업 허용을 켜주세요.');
    return false;
  }
  roomWin = w;
  try { w.focus(); } catch { /* noop */ }
  return true;
}

/**
 * 이미 열려 있는 방 창을 앞으로만 낸다. ALT+TAB 하듯이.
 *
 * window.open 에 주소를 같이 주면 브라우저는 그 창을 찾아준 다음 그 주소로
 * 다시 보낸다 — 방이 처음부터 새로 뜨는 이유가 이것이다. 주소를 빈 문자열로
 * 주면 찾기만 하고 보내지는 않는다. 다만 그 이름의 창이 없으면 빈 창이
 * 새로 생기니, 빈 창일 때만 방 주소로 보내준다.
 */
function focusRoomWindow(room) {
  if (roomWin && !roomWin.closed) {
    try { roomWin.focus(); return true; } catch { /* 창이 사라졌다 */ }
  }

  let w = null;
  try {
    w = window.open('', `r6room${room}`, roomWinFeatures());
  } catch { /* 브라우저가 막았다 */ }
  if (!w) return openRoomWindow(room);

  // 방금 만들어진 빈 창인지, 원래 있던 방 창인지
  let blank = false;
  try {
    const href = w.location.href;
    blank = !href || href === 'about:blank';
  } catch { blank = false; }   // 남의 주소라 못 읽는다 = 있던 창이다

  if (blank) {
    try { w.location.replace(`/#room=${room}`); }
    catch { try { w.location.href = `/#room=${room}`; } catch { /* noop */ } }
  }
  roomWin = w;
  try { w.focus(); } catch { /* noop */ }
  return true;
}

async function leaveRoom() {
  // 방만 띄운 창에서는 나가는 순간 보여줄 것이 없다. 목록을 기다렸다가
  // 빈 화면을 그리는 대신, 나간다고 알리고 창을 바로 닫는다.
  if (isRoomWindow) { leaveAndCloseRoomWindow(); return; }

  leavingOnPurpose = true;
  try {
    await apiPost('/api/room', { action: 'leave' });
    await loadRooms();
    renderLauncher();
  } catch (e) { showToast(e.message); }
  finally { leavingOnPurpose = false; }
}

/**
 * 방 창에서 나가기를 눌렀을 때.
 *
 * 응답을 기다리면 창이 그만큼 멈춰 있고, 기다린 끝에 그릴 화면도 없다.
 * keepalive 로 보내두면 창이 닫혀도 요청은 끝까지 간다 — 창을 닫을 때
 * 쓰는 길과 같다. 못 가더라도 3분 뒤 서버가 알아서 자리를 비운다.
 */
function leaveAndCloseRoomWindow() {
  leavingOnPurpose = true;
  clearRoomWindow();
  sendLeaveBeacon();
  try { window.close(); } catch { /* noop */ }
  // 스스로 열지 않은 창은 브라우저가 닫아주지 않는다. 검은 화면만 남지 않도록.
  setTimeout(() => {
    if (!window.closed) showRoomFail('방에서 나왔습니다 · 창을 닫아주세요.');
  }, 400);
}

/** 창이 닫히는 중에도 끝까지 가는 나가기 요청 */
function sendLeaveBeacon() {
  try {
    fetch('/api/room', {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authToken },
      body: JSON.stringify({ action: 'leave' }),
    }).catch(() => {});
  } catch { /* noop */ }
}

/* ---------- 방장이 명단에서 하는 일 ---------- */

/**
 * 명단의 이름을 오른쪽 클릭하면 뜨는 작은 메뉴.
 * 방장에게만, 자기 자신이 아닌 사람에게만 열린다.
 * 오른쪽 버튼이 없는 휴대폰을 위해 그냥 눌러도 열리게 해두었다.
 */
let seatMenuOpenedAt = 0;

function openSeatMenu(handle, x, y) {
  const box = document.getElementById('seatMenu');
  if (!box) return;
  const who = document.getElementById('seatMenuWho');
  if (who) who.textContent = handle;
  box.dataset.handle = handle;
  box.hidden = false;
  seatMenuOpenedAt = Date.now();

  // 화면 밖으로 나가지 않게 안쪽으로 당긴다
  const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.min(x, window.innerWidth - w - 8) + 'px';
  box.style.top = Math.min(y, window.innerHeight - h - 8) + 'px';
}

function closeSeatMenu() {
  const box = document.getElementById('seatMenu');
  if (box) box.hidden = true;
}

async function giveHostTo(handle) {
  closeSeatMenu();
  if (!confirm(`${handle} 님에게 방장을 넘길까요?\n\n실행하기 버튼도 그 사람에게 넘어갑니다.`)) return;
  try {
    await apiPost('/api/room', { action: 'giveHost', handle });
    await loadRooms();
    renderLauncher();
    showToast(`${handle} 님이 방장이 되었습니다.`);
  } catch (e) { showToast(e.message); }
}

async function kickMember(handle) {
  closeSeatMenu();
  if (!confirm(`${handle} 님을 방에서 내보낼까요?\n\n다시 들어오는 것을 막지는 않습니다.`)) return;
  try {
    await apiPost('/api/room', { action: 'kick', handle });
    await loadRooms();
    renderLauncher();
    showToast(`${handle} 님을 내보냈습니다.`);
  } catch (e) { showToast(e.message); }
}

function initSeatMenu() {
  const box = document.getElementById('seatMenu');
  const seats = document.getElementById('roomSeats');
  if (!box || !seats) return;

  const open = (e) => {
    const seat = e.target.closest('.seat');
    if (!seat || !seat.dataset.h) return;
    const r = myRoomData();
    if (!isHost(r)) return;                       // 방장만
    if (me && seat.dataset.h === me.handle) return;  // 자기 자신은 빼고
    e.preventDefault();
    openSeatMenu(seat.dataset.h, e.clientX, e.clientY);
  };
  seats.addEventListener('contextmenu', open);
  seats.addEventListener('click', open);

  box.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-do]');
    if (!btn) return;
    const handle = box.dataset.handle;
    if (btn.dataset.do === 'host') giveHostTo(handle);
    else kickMember(handle);
  });

  document.addEventListener('click', (e) => {
    if (!box.hidden && !box.contains(e.target) && !e.target.closest('.seat')) closeSeatMenu();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSeatMenu(); });
  window.addEventListener('resize', closeSeatMenu);
  // 화면이 움직이면 닫는다. 다만 열자마자 오는 스크롤은 무시한다 —
  // 이름이 화면 밖에 있었으면 브라우저가 먼저 끌어올리는데, 그 스크롤이
  // 방금 연 메뉴를 도로 닫아버린다.
  window.addEventListener('scroll', () => {
    if (Date.now() - seatMenuOpenedAt > 300) closeSeatMenu();
  }, true);
}

async function startRoom(known) {
  const input = document.getElementById('startAddr');
  const err = document.getElementById('startErr');
  const address = known !== undefined ? known : (input ? input.value.trim() : '');
  if (err) err.textContent = '';
  try {
    const d = await apiPost('/api/room', { action: 'start', address });
    closeModal();
    // 3·2·1 을 세고 게임을 띄운다. 방에 있는 사람들도 같은 시각에 맞춰 함께 센다.
    // 서버가 정한 주소를 그대로 쓴다 (공인 IP 방식이면 서버만 알고 있다).
    // 목록 새로고침을 기다리고 나서 세면 그만큼 3초가 깎인다. 먼저 세고,
    // 화면은 뒤따라 맞춘다.
    playCountdown(d.startedAt || Date.now(), () => launchGame(d.address, 'create'));
    loadRooms().then(renderLauncher).catch(() => {});
  } catch (e) {
    if (e.data && e.data.needSetup) { hostSetupFlow(e.data); return; }
    if (err) err.textContent = e.message;
    else showToast(e.message);
  }
}

/**
 * 이 PC 를 방장으로 준비하고, 끝나면 저절로 실행한다.
 *
 * 실행하기를 눌렀는데 서버가 "이 PC 는 아직 중계 서버에 붙어 있지 않다"(needSetup)고 하면
 * 일회 표로 준비 창(r6clan://register → r6launch.bat → r6host.ps1)을 연다. 그 창이
 * WireGuard·열쇠·방화벽·감시를 깔고 터널을 붙이면, 서버가 그 PC 를 보게 되고 실행이 통과한다.
 * 그때까지 5초마다 실행을 다시 시도한다 — 방장이 버튼을 다시 찾을 필요가 없다.
 */
let hostSetupBusy = false;
async function hostSetupFlow(info) {
  if (hostSetupBusy) return;
  hostSetupBusy = true;
  let cancelled = false;
  const first = info.reason === 'new';
  openModal(`
    <h3>방장 PC 준비</h3>
    <div class="foot-note" style="margin-top:0;">
      ${first ? '이 계정으로 처음 방장을 합니다.' : '이 PC 가 아직 중계 서버에 연결되어 있지 않습니다.'}
      <b>처음 한 번</b>만 이 PC 를 준비합니다 (1~2분).<br>
      Windows 확인 창이 뜨면 <b>"예"</b> 를 눌러 주세요. 끝나면 게임이 저절로 실행됩니다.
    </div>
    <div class="setup-state" id="setupState">준비 창을 여는 중…</div>
    <div class="foot-note" id="setupHint"></div>
    <button class="btn-ghost" id="setupCancel">그만두기</button>`);
  const state = document.getElementById('setupState');
  const hint = document.getElementById('setupHint');
  const cancel = document.getElementById('setupCancel');
  if (cancel) cancel.addEventListener('click', () => { cancelled = true; closeModal(); });

  window.location.href = GAME_PROTOCOL + 'register/' + encodeURIComponent(info.token);

  const started = Date.now();
  const LIMIT = 4 * 60 * 1000;
  try {
    while (!cancelled && Date.now() - started < LIMIT) {
      await new Promise(r => setTimeout(r, 5000));
      // 창을 다른 방법(바깥 클릭 등)으로 닫았어도 그만둔 것으로 본다 — 몇 분 뒤 게임이 불쑥 켜지면 안 된다
      const ov = document.getElementById('modalOverlay');
      if (ov && !ov.classList.contains('show')) cancelled = true;
      if (cancelled) return;
      const sec = Math.round((Date.now() - started) / 1000);
      if (state) state.textContent = `준비 중… ${sec}초`;
      if (hint && sec >= 40) {
        hint.innerHTML = '확인 창이 안 보이면 작업 표시줄을 확인해 주세요 · '
          + '준비 창 대신 <b>게임이 켜졌다면</b> 런쳐 탭의 <code>r6setup.bat</code> 을 한 번 실행한 뒤 다시 실행하기를 눌러 주세요.';
      }
      try {
        const d = await apiPost('/api/room', { action: 'start', address: '' });
        closeModal();
        showToast('방장 준비가 끝났습니다 · 게임을 실행합니다.');
        playCountdown(d.startedAt || Date.now(), () => launchGame(d.address, 'create'));
        loadRooms().then(renderLauncher).catch(() => {});
        return;
      } catch (e) {
        if (!(e.data && e.data.needSetup)) {
          if (state) state.textContent = e.message;
          return;
        }
      }
    }
    if (!cancelled && state) {
      state.textContent = '아직 준비가 끝나지 않았습니다.';
      if (hint) hint.innerHTML = '준비 창에 오류가 있었다면 그 화면을 웹마스터에게 보내 주세요 · '
        + '<code>C:\\R6Clan\\r6host.log</code> 에 기록이 남습니다. 실행하기를 다시 누르면 처음부터 다시 합니다.';
    }
  } finally {
    hostSetupBusy = false;
  }
}

async function sendChat() { await postChat('chatInput', 'say'); }

/** 대기실에 한마디. 방 밖에 있는 사람들이 함께 본다. */
async function sendLobbyChat() { await postChat('lobbyInput', 'sayLobby'); }

/**
 * 적은 말을 보낸다.
 *
 * 누르자마자 내 화면에 먼저 띄운다. 서버를 다녀올 때까지 아무 일도 일어나지
 * 않으면 안 눌린 줄 알고 또 누르게 된다. 서버가 담은 결과를 그대로 돌려주므로
 * 다시 물어볼 필요도 없다 — 왕복 한 번으로 끝난다.
 *
 * 못 보냈으면 띄웠던 줄을 걷어내고 지웠던 글을 입력칸에 되돌린다.
 */
async function postChat(inputId, action) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  input.value = '';

  const lobby = action === 'sayLobby';
  const list = lobby ? lobbyMsgs : roomMsgs;
  const pending = { id: `p${Date.now()}`, handle: me ? me.handle : '', body: text, ts: Date.now() };
  list.push(pending);
  if (lobby) renderLobbyChat(); else renderChatLog();

  try {
    const d = await apiPost('/api/room', { action, body: text });
    if (d && d.messages) {
      if (lobby) lobbyMsgs = d.messages; else roomMsgs = d.messages;
    }
  } catch (e) {
    const i = list.indexOf(pending);
    if (i >= 0) list.splice(i, 1);
    input.value = text;
    showToast(e.message);
  }
  if (lobby) renderLobbyChat(); else renderChatLog();
}

/**
 * 이 PC 를 방장으로 등록한다.
 * 사이트가 15분짜리 일회 표를 주고, r6clan://register/<표> 로 런쳐(r6launch.bat)를 부른다.
 * 런쳐가 r6host.ps1 을 받아 관리자 권한으로 돌린다 — WireGuard 설치, 열쇠 만들기(비밀키는
 * PC 밖으로 안 나감), 중계 서버 등록, 방화벽, 넘기기 감시까지. 다시 누르면 열쇠만 새로 바뀐다.
 */
async function registerHostPc() {
  if (!isLoggedIn()) { showToast('로그인한 뒤에 눌러 주세요.'); return; }
  try {
    const d = await apiPost('/api/room', { action: 'relayToken' });
    showToast('방장 등록 창을 엽니다 · Windows 확인 창에서 "예" 를 눌러 주세요.');
    window.location.href = GAME_PROTOCOL + 'register/' + encodeURIComponent(d.token);
  } catch (e) {
    showToast(e.message);
  }
}

function initLauncherEvents() {
  const grid = document.getElementById('roomGrid');
  if (grid) grid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-enter]');
    if (btn) enterRoom(Number(btn.dataset.enter));
  });

  const login = document.getElementById('lcLoginBtn');
  if (login) login.addEventListener('click', showLoginModal);

  const reg = document.getElementById('relayRegBtn');
  if (reg) reg.addEventListener('click', registerHostPc);

  const ipEdit = document.getElementById('myIpEdit');
  if (ipEdit) ipEdit.addEventListener('click', showIpModal);

  const failClose = document.getElementById('roomFailClose');
  if (failClose) failClose.addEventListener('click', () => window.close());

  const reopen = document.getElementById('lcAwayOpen');
  if (reopen) reopen.addEventListener('click', () => {
    const r = myRoomData();
    if (r) focusRoomWindow(r.room);
  });
  const awayLeave = document.getElementById('lcAwayLeave');
  if (awayLeave) awayLeave.addEventListener('click', () => {
    // 창은 스스로 닫지 못하니(열어준 창만 닫을 수 있다) 표시를 지워 둘을 떼어놓는다
    try { if (roomWin && !roomWin.closed) roomWin.close(); } catch { /* noop */ }
    roomWin = null;
    clearRoomWindow();
    leaveRoom();
  });

  const copy = document.getElementById('addrCopy');
  if (copy) copy.addEventListener('click', async () => {
    const v = document.getElementById('addrValue');
    const text = v ? v.textContent : '';
    if (!text) return;
    showToast(await copyText(text) ? `${text} 복사했습니다.` : '복사하지 못했습니다. 주소를 직접 적어주세요.');
  });

  const send = document.getElementById('chatSend');
  if (send) send.addEventListener('click', sendChat);
  const input = document.getElementById('chatInput');
  if (input) input.addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

  const lsend = document.getElementById('lobbySend');
  if (lsend) lsend.addEventListener('click', sendLobbyChat);
  const linput = document.getElementById('lobbyInput');
  if (linput) linput.addEventListener('keydown', e => { if (e.key === 'Enter') sendLobbyChat(); });

  // 런쳐를 보고 있는 동안만 계속 받아온다. 이 요청이 자리를 지키는 신호도 된다.
  const panel = document.getElementById('tab-launcher');
  if (!panel) return;
  let last = 0;
  setInterval(async () => {
    if (!panel.classList.contains('active') || !isLoggedIn()) return;
    // 화면이 가려져 있을 때 —
    //  · 게임 중이면 계속 부른다. 전체화면에 가려진 것일 뿐 자리를 지켜야 한다.
    //  · 방에 있고 방금까지 움직였으면 자리 지킬 만큼만(1분) 부른다.
    //  · 방 밖이거나 한참 자리를 비웠으면 아예 부르지 않는다.
    //    (서버는 3분 잠잠하면 방에서 빼주므로 자리도 저절로 풀린다)
    const away = !pageVisible();
    if (away && !playing() && (!myRoom || idleAway())) return;
    const gap = (away || playing()) ? PLAYING_POLL_MS : 2000;
    if (Date.now() - last < gap) return;
    last = Date.now();
    if (isRoomWindow) markRoomWindow();
    await loadRooms();
    renderLauncher();
    maybePlayRoomCountdown();
  }, 500);
}

/**
 * 게임이 켜져 있는 동안에는 천천히 받아온다.
 *
 * 레인보우식스는 전체화면을 독차지하는 옛 게임이라, 켜고 나면 Alt+Tab 으로
 * 빠져나와 이 화면을 닫을 수가 없다. 그래서 스스로 물러난다 — 2초마다 묻던
 * 것을 1분에 한 번으로 줄인다. 자리를 지키는 신호이기도 하므로 아주 끊지는
 * 않는다(3분 잠잠하면 방에서 빠진다). 화면으로 돌아오면 곧바로 원래대로.
 */
const PLAYING_POLL_MS = 60000;
const PLAYING_MAX_MS = 6 * 60 * 60 * 1000;   // 켜둔 채 잊어버려도 언젠가는 풀린다
let playingAt = 0;

function playing() {
  if (!playingAt) return false;
  if (Date.now() - playingAt > PLAYING_MAX_MS) { playingAt = 0; return false; }
  return true;
}

function startPlaying() { playingAt = Date.now(); }
function stopPlaying() { playingAt = 0; }

function initPlayingWatch() {
  // 게임을 끄고 브라우저로 돌아온 순간이 곧 "다시 보고 있다"는 신호다
  document.addEventListener('visibilitychange', () => { if (!document.hidden) stopPlaying(); });
  window.addEventListener('focus', stopPlaying);
  window.addEventListener('pointerdown', stopPlaying);
  window.addEventListener('keydown', stopPlaying);
}

/* ---------- 경기 기록 ---------- */

async function recordTeamMatch(winners, losers) {
  const btn = document.getElementById('submitMatch');
  btn.disabled = true;
  try {
    const r = await apiPost('/api/match', { winners, losers });
    await refreshAll();
    clearPicks();
    showToast(`승리 ${winners.length}명 / 패배 ${losers.length}명 기록 완료`);
    // 점수가 빠진 사람이 있으면 한 번 더, 사라지지 않는 줄로 알린다.
    // 토스트만으로는 못 보고 지나치기 쉬운 이야기다.
    showNoScore(r && r.noScore);
  } catch (e) {
    showToast(e.message);
    btn.disabled = false;
  }
}

/**
 * 출석 체크가 없어 점수가 빠진 사람을 알린다.
 * 서버가 돌려준 명단을 그대로 쓴다 — 실제로 어떻게 처리되었는지는 서버만 안다.
 */
function showNoScore(list) {
  const box = document.getElementById('noScoreBar');
  if (!box) return;
  const miss = Array.isArray(list) ? list : [];
  box.textContent = noScoreText(miss);
  box.hidden = !miss.length;
  if (miss.length) showToast(noScoreText(miss));
}

/* ---------- 데이터 관리 ---------- */

async function exportData() {
  try {
    const d = await apiGet('/api/data');
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ladder_backup_${formatDateTime(Date.now()).replace(/[: ]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('데이터를 내보냈습니다.');
  } catch (e) { showToast(e.message); }
}

async function handleImportFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  if (!confirm('가져오기를 진행하면 현재 랭킹·기록이 모두 덮어써집니다. 계속하시겠습니까?')) {
    e.target.value = ''; return;
  }
  try {
    const payload = JSON.parse(await file.text());
    await apiPost('/api/data', { action: 'import', payload, mode: 'replace' });
    await refreshAll();
    showToast('데이터를 가져왔습니다.');
  } catch (err) {
    showToast('가져오기 실패: ' + err.message);
  }
  e.target.value = '';
}

/* ---------- 호스트 룰렛 ---------- */

/**
 * 판을 짜고 팀마다 호스트 순번을 매긴다.
 *
 * 두 팀(A·B)으로 한 경기를 하거나, 네 팀(A·B / C·D)으로 두 경기를 동시에 한다.
 * 8:8 한 경기는 사람이 많아 오래 걸려서, 열여섯이 모이면 네 명씩 나눠
 * 두 경기를 돌리고 싶다는 말에서 나온 길이다.
 *
 * 팀도 순번도 서버가 정한다. 화면이 하는 일은 서버가 준 답에 판을 맞춰
 * 세우는 것뿐이다 — 그래야 돌린 사람이 짜 넣을 수 없다.
 */
const RL_TEAM_OPTIONS = [2, 4];
/**
 * 고를 수 있는 머릿수. 팀 인원이 아니라 모인 사람 수로 고른다 —
 * 스물둘·스물여섯처럼 네 팀으로 딱 떨어지지 않는 수가 있기 때문이다.
 * api/match.js 의 HOST_TOTAL_MIN·HOST_TOTAL_MAX 와 같아야 한다.
 */
const RL_TOTAL_MAX = 26;
const RL_TOTAL_MIN = { 2: 4, 4: 8 };
const RL_PICK_KEY = 'r6-host-pick';
const RL_SIZE_KEY = 'r6-host-total';
const RL_TEAMS_KEY = 'r6-host-teams';
/** 조각이 이보다 많으면 이름이 겹친다 — 그때는 적지 않는다 */
const RL_NAME_MAX = 16;
const RL_SPIN_MS = 4600;

let rlPicked = new Set();
let rlTeamCount = 2;
let rlTotal = 8;
let rlDraw = null;        // 지금 화면에 올라와 있는 판
let rlSpinning = false;
let rlBusy = false;       // 서버에 묻는 중
/** 판에 그려 둔 차례와 돌린 각도. 팀 이름을 열쇠로 쓴다. */
let rlWheel = {};
let rlAngle = {};
let rlTimer = null;
let rlLogPage = 1;
let rlLogData = null;

function rlReadJson(key) {
  try {
    const v = JSON.parse(readKey(key) || 'null');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
function rlSavePicked() { writeKey(RL_PICK_KEY, JSON.stringify([...rlPicked]), true); }

/** 이번 달 포인트 높은 순. 같으면 승수, 그 다음 아이디 순. */
function rlRanked() {
  return [...players].sort((a, b) =>
    (b.point - a.point) || (b.wins - a.wins)
    || a.handle.localeCompare(b.handle, 'en', { sensitivity: 'base' }));
}

/** 체크해둔 사람 중 지금도 명단에 있는 사람만 — 탈퇴한 사람은 빠진다 */
function rlEntries() {
  return rlRanked().filter(p => rlPicked.has(p.handle)).map(p => p.handle);
}

/** 화면에 보여줄 사람 — 검색어가 있으면 거기 걸리는 사람만 */
function rlShown() {
  const el = document.getElementById('rlSearch');
  const term = (el ? el.value : '').trim().toLowerCase();
  const all = rlRanked();
  if (!term) return all;
  return all.filter(p => p.handle.toLowerCase().includes(term)
    || String(p.clan || '').toLowerCase().includes(term));
}

/** 고를 수 있는 머릿수 — 짝수만 */
function rlTotals(teams) {
  const out = [];
  for (let n = RL_TOTAL_MIN[teams]; n <= RL_TOTAL_MAX; n += 2) out.push(n);
  return out;
}

/**
 * 팀마다 몇 명씩 들어가는지. api/match.js 의 groupSizes() 와 같아야 한다.
 * 한 경기 안의 두 팀은 언제나 같은 인원이고, 경기끼리는 다를 수 있다.
 */
function rlGroupSizes(total, teams) {
  if (teams === 2) return [total / 2, total / 2];
  const half = total / 2;
  const big = Math.ceil(half / 2);
  return [big, big, half - big, half - big];
}

/** '8:8' · '6:6 · 5:5' 처럼 대진을 적는다 */
function rlSizeText(total, teams) {
  const g = rlGroupSizes(total, teams);
  const out = [];
  for (let i = 0; i < g.length; i += 2) out.push(`${g[i]}:${g[i + 1]}`);
  return out.join(' · ');
}

/** 지금 고른 짜임에 필요한 인원 */
function rlNeed() { return rlTotal; }

/* ---- 판 짜기 화면 ---- */

function renderRlTeams() {
  const box = document.getElementById('rlTeams');
  if (!box) return;
  const label = { 2: '2팀 · A·B 한 경기', 4: '4팀 · A·B / C·D 두 경기' };
  box.innerHTML = RL_TEAM_OPTIONS.map(n =>
    `<button type="button" class="rl-size rl-wide${n === rlTeamCount ? ' on' : ''}" data-teams="${n}"
       aria-pressed="${n === rlTeamCount}">${label[n]}</button>`).join('');
}

function renderRlSizes() {
  const box = document.getElementById('rlSizes');
  if (!box) return;
  box.innerHTML = rlTotals(rlTeamCount).map(n =>
    `<button type="button" class="rl-size${n === rlTotal ? ' on' : ''}" data-size="${n}"
       aria-pressed="${n === rlTotal}">${n}명<span class="rl-size-n">${rlSizeText(n, rlTeamCount)}</span></button>`
  ).join('');
}

function renderRlList() {
  const list = document.getElementById('rlList');
  if (!list) return;
  const shown = rlShown();
  const rank = new Map(rlRanked().map((p, i) => [p.handle, i + 1]));
  const n = rlEntries().length;
  const full = n >= rlNeed();
  list.innerHTML = shown.length
    ? shown.map(p => {
        const on = rlPicked.has(p.handle);
        // 정원이 찼으면 더 고르지 못하게 막는다 — 눌러본 뒤 거절당하지 않도록
        const off = !on && full;
        return `<label class="check-item${off ? ' full' : ''}">
          <input type="checkbox" value="${esc(p.handle)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}>
          <span>${esc(p.handle)}</span> <span class="clan-mini">${esc(p.clan)}</span>
          <span class="rl-rk">${rank.get(p.handle)}위 · ${p.point}점</span>
        </label>`;
      }).join('')
    : '<div class="rl-empty">찾는 아이디가 없습니다.</div>';
}

function renderRlPick() {
  const n = rlEntries().length;
  const need = rlNeed();

  const cnt = document.getElementById('rlCount');
  if (cnt) { cnt.textContent = `${n} / ${need}명`; cnt.classList.toggle('on', n > 0); }

  const clear = document.getElementById('rlNone');
  if (clear) { clear.hidden = !n; clear.textContent = `✕ 전체 해제 ${n}명`; }

  const note = document.getElementById('rlNote');
  if (note) {
    const how = rlTeamCount === 2 ? 'A·B 두 팀' : 'A·B·C·D 네 팀';
    const deal = rlSizeText(need, rlTeamCount);
    if (!me) note.textContent = '로그인하면 룰렛을 돌릴 수 있습니다.';
    else if (n < need) note.textContent = `${rlTeamCount}팀 ${deal} 은 ${need}명이 필요합니다 · ${need - n}명 더 체크해주세요.`;
    else note.textContent = `${need}명이 모였습니다 · 돌리면 ${how}(${deal})과 팀별 호스트가 한 번에 정해집니다.`;
  }

  const go = document.getElementById('rlGo');
  if (go) {
    go.disabled = !me || rlBusy || rlSpinning || n !== need;
    go.textContent = rlBusy ? '나누는 중…'
      : (rlSpinning ? '돌리는 중…' : `${rlTeamCount}팀으로 나누고 룰렛 돌리기`);
  }
}

function renderRoulette() {
  renderRlTeams();
  renderRlSizes();
  renderRlList();
  renderRlPick();
}

/* ---- 룰렛 ---- */

/**
 * 한 팀의 판을 그린다. 12시에서 시계 방향으로 한 조각씩, 모두 같은 크기다.
 * 조각이 같아야 확률이 같다는 것이 눈으로 보인다.
 */
function rlDrawWheel(name, list) {
  const g = document.getElementById('rlSpin' + name);
  if (!g) return;
  const n = list.length;
  const C = 100, R = 92;
  if (!n) { g.innerHTML = `<circle cx="${C}" cy="${C}" r="${R}" fill="var(--surface-sunken)"/>`; return; }

  const step = 360 / n;
  // 12시를 0도로 두고 시계 방향으로 잰다 — 바늘이 12시에 박혀 있기 때문이다
  const pt = (deg, r) => {
    const a = (deg - 90) * Math.PI / 180;
    return [(C + r * Math.cos(a)).toFixed(2), (C + r * Math.sin(a)).toFixed(2)];
  };
  // 조각은 색으로 나누지 않는다. 색·선·걸린 칸은 모두 CSS 가 맡고,
  // 여기서는 어느 조각이 누구인지만 data-i 로 적어 둔다.
  const parts = list.map((h, i) => {
    if (n === 1) return `<circle class="rl-slice" data-i="0" cx="${C}" cy="${C}" r="${R}"/>`;
    const [x1, y1] = pt(i * step, R);
    const [x2, y2] = pt((i + 1) * step, R);
    const big = step > 180 ? 1 : 0;
    return `<path class="rl-slice" data-i="${i}" d="M ${C} ${C} L ${x1} ${y1} A ${R} ${R} 0 ${big} 1 ${x2} ${y2} Z"/>`;
  });

  if (n <= RL_NAME_MAX) {
    const size = Math.max(5.2, Math.min(10, 110 / n));
    list.forEach((h, i) => {
      const mid = i * step + step / 2;
      // 아래쪽 절반은 그대로 두면 글자가 거꾸로 선다. 반 바퀴 돌려 바로 세운다.
      const flip = mid > 180;
      const rot = flip ? mid + 90 : mid - 90;
      const x = flip ? -(R - 7) : (R - 7);
      const nm = h.length > 11 ? h.slice(0, 10) + '…' : h;
      parts.push(`<g transform="translate(${C},${C}) rotate(${rot.toFixed(2)})">`
        + `<text class="rl-name" x="${x}" y="0" font-size="${size.toFixed(1)}"`
        + ` text-anchor="${flip ? 'start' : 'end'}" dominant-baseline="central">${esc(nm)}</text></g>`);
    });
  }
  g.innerHTML = parts.join('');
}

/**
 * 걸린 칸 하나를 켠다. 판이 멈춘 뒤에만 부른다 —
 * 도는 동안 켜져 있으면 돌릴 까닭이 없다.
 */
function rlMarkWon(name, list, winner) {
  const g = document.getElementById('rlSpin' + name);
  if (!g) return;
  const i = list.indexOf(winner);
  g.querySelectorAll('.rl-slice').forEach(el => {
    el.classList.toggle('won', Number(el.dataset.i) === i);
  });
}

/** 그 사람이 바늘 아래 서도록 판을 돌린다 */
function rlSpinTo(name, list, winner, slow) {
  const g = document.getElementById('rlSpin' + name);
  if (!g) return;
  const n = list.length;
  const i = Math.max(0, list.indexOf(winner));
  const step = 360 / n;
  // 조각 한가운데에서 조금 비켜 세운다 — 매번 같은 자리에 서면 짜여 보인다
  const mid = i * step + step / 2 + (Math.random() - 0.5) * step * 0.6;
  const turns = slow ? 0 : 5 + Math.floor(Math.random() * 3);
  const cur = rlAngle[name] || 0;
  const need = (360 - ((cur + mid) % 360) + 360) % 360;
  rlAngle[name] = cur + turns * 360 + need;

  g.style.transition = `transform ${(slow ? 600 : RL_SPIN_MS) / 1000}s cubic-bezier(.16,.68,.2,1)`;
  g.style.transform = `rotate(${rlAngle[name]}deg)`;
}

/** 팀 한 칸 */
function rlTeamHtml(name) {
  return `<div class="rl-team" data-team="${name}">
    <div class="rl-team-h">
      <span class="rl-team-n">${name} TEAM</span>
      <span class="rl-first off" id="rlFirst${name}">선호스트 · 먼저 잡습니다</span>
    </div>
    <div class="rl-wheel-wrap">
      <div class="rl-pin" aria-hidden="true"></div>
      <svg class="rl-wheel" viewBox="0 0 200 200" role="img" aria-label="${name}팀 호스트 룰렛">
        <g class="rl-spin" id="rlSpin${name}"></g>
        <circle cx="100" cy="100" r="95" fill="none" stroke="var(--border-strong)" stroke-width="2"/>
        <circle cx="100" cy="100" r="15" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="2"/>
      </svg>
    </div>
    <div class="rl-host"><span class="rl-host-k">HOST</span><b id="rlHost${name}">…</b></div>
    <div class="rl-roster" id="rlRoster${name}"></div>
  </div>`;
}

/** 돌리기 전 — 자리를 짓고 이름칸을 비운 채 판만 보여준다 */
function rlStagePre(draw) {
  const stage = document.getElementById('rlStage');
  const box = document.getElementById('rlMatches');
  if (!stage || !box) return;
  stage.hidden = false;
  const when = document.getElementById('rlWhen');
  if (when) when.textContent = `${formatDateTime(draw.ts)} · ${draw.by} 님이 돌림`;

  const many = draw.pairs.length > 1;
  box.innerHTML = draw.pairs.map((p, i) => `<div class="rl-match">
      ${many ? `<div class="rl-match-h">${i + 1}경기 · ${p.a} vs ${p.b}</div>` : ''}
      <div class="rl-teams">${rlTeamHtml(p.a)}${rlTeamHtml(p.b)}</div>
      <div class="rl-first-line" id="rlFirstLine${i}" hidden></div>
      <div class="rl-finish" data-pair="${i}" hidden>
        <div class="side-label">경기 결과 · Report</div>
        <div class="foot-note" style="margin-top:0;margin-bottom:10px;">
          나눠준 팀 그대로 점수가 들어갑니다 · 리폿 탭에 쓰는 것과 같은 기록이라 <b>두 번 쓰지 마세요</b>.<br>
          중간에 사람이 바뀌어 리폿 탭에 손으로 썼다면 <b>수기작성</b> 을 눌러 표시해두세요 · 점수는 건드리지 않습니다.
        </div>
        <div class="rl-win-btns">
          <button type="button" class="btn-mini rl-win" data-win="${p.a}">${p.a} Team 승리</button>
          <button type="button" class="btn-mini rl-win" data-win="${p.b}">${p.b} Team 승리</button>
          <button type="button" class="btn-mini rl-win rl-manual" data-manual="1">수기작성</button>
        </div>
      </div>
      <div class="rl-done" id="rlDone${i}" hidden></div>
    </div>`).join('');

  rlAngle = {};
  rlWheel = {};
  for (const t of draw.teams) {
    // 판에 그리는 차례는 한 번 굴려 둔다. 순번 그대로 그리면 호스트가 늘
    // 첫 조각이라 돌리기도 전에 어디 설지 보인다.
    const cut = Math.floor(Math.random() * t.order.length);
    rlWheel[t.name] = [...t.order.slice(cut), ...t.order.slice(0, cut)];
    rlDrawWheel(t.name, rlWheel[t.name]);
    // 순번은 판이 멈춘 뒤에 밝힌다 — 미리 보이면 돌릴 까닭이 없다
    renderRlRoster(t.name, t.order, false);
  }
}

/**
 * 팀 명단. 적힌 차례가 곧 호스트 순번이다.
 *
 * 1순위가 호스트를 못 잡는 일이 있어서 끝까지 번호를 매겨 둔다 —
 * 그때마다 다시 돌리지 않고 다음 순위가 맡으면 된다.
 * show 가 거짓이면 아직 돌리는 중이라 순번을 감춘다.
 */
function renderRlRoster(name, list, show) {
  const box = document.getElementById('rlRoster' + name);
  if (!box) return;
  // 등수·점수는 적지 않는다. 팀은 이미 나뉘었고 여기서 볼 것은 호스트 차례뿐이다 —
  // 숫자를 같이 두면 누가 센 팀인지 따지게 된다. (고를 때는 참가자 칸에 나온다)
  box.innerHTML = list.map((h, i) => `<div class="rl-mem${show && i === 0 ? ' host' : ''}">
      <span class="rl-ord${show ? '' : ' off'}">${show ? (i + 1) + '순위' : '·'}</span>
      <span>${esc(h)}</span>
    </div>`).join('');
}

/** 멈춘 뒤 — 호스트와 선호스트를 적고 결과 버튼을 연다 */
function rlStagePost() {
  if (!rlSpinning) return;
  rlSpinning = false;
  clearTimeout(rlTimer);
  const d = rlDraw;
  if (!d) { renderRlPick(); return; }

  for (const t of d.teams) {
    rlMarkWon(t.name, rlWheel[t.name] || t.order, t.order[0]);
    const el = document.getElementById('rlHost' + t.name);
    if (el) {
      el.textContent = t.order[0];
      el.classList.remove('hit');
      void el.offsetWidth;
      el.classList.add('hit');
    }
    renderRlRoster(t.name, t.order, true);
  }

  d.pairs.forEach((p, i) => {
    for (const name of [p.a, p.b]) {
      const badge = document.getElementById('rlFirst' + name);
      if (badge) badge.classList.toggle('off', p.first !== name);
    }
    const line = document.getElementById('rlFirstLine' + i);
    if (line) {
      const host = rlHostOf(d, p.first);
      line.innerHTML = `호스트는 <b>${esc(p.first)} Team · ${esc(host)}</b> 님이 먼저 잡습니다.`
        + `<div class="rl-first-sub">1순위가 호스트를 못 잡으면 2순위, 그래도 안 되면 3순위가 맡습니다 ·`
        + ` 다시 돌릴 것 없습니다.</div>`;
      line.hidden = false;
    }
    rlShowResult(i);
  });

  renderRlPick();
  const tell = d.pairs.map(p => `${p.first} 먼저`).join(' · ');
  showToast(`팀을 나눴습니다 · ${tell}`);
}

/** 그 팀의 1순위 */
function rlHostOf(d, name) {
  const t = d.teams.find(x => x.name === name);
  return t ? t.order[0] : '';
}

/** 결과 등록 칸 — 아직이면 버튼, 끝났으면 적어둔 결과 */
function rlShowResult(i) {
  const d = rlDraw;
  if (!d) return;
  const p = d.pairs[i];
  const fin = document.querySelector(`.rl-finish[data-pair="${i}"]`);
  const done = document.getElementById('rlDone' + i);
  if (!p || !fin || !done) return;

  if (p.result) {
    fin.hidden = true;
    done.hidden = false;
    done.innerHTML = `경기 결과: <b>${esc(p.result)} Team 승리</b>`
      + ` · ${esc(p.by || '')} 님이 등록`
      + (p.at ? ` · ${esc(formatDateTime(p.at))}` : '');
    return;
  }
  if (p.manual) {
    fin.hidden = true;
    done.hidden = false;
    done.innerHTML = `경기 결과: <b>수기작성</b> · 리폿 탭에 손으로 쓴 판입니다`
      + ` · 사유: ${esc(p.manual.reason || '')}`
      + ` · ${esc(p.manual.by || '')} 님이 표시`
      + (p.manual.at ? ` · ${esc(formatDateTime(p.manual.at))}` : '')
      + (rlCanUnmark(p) ? ` <button type="button" class="rl-log-undo" data-unmark="${i}">표시 지우기</button>` : '');
    return;
  }
  done.hidden = true;
  fin.hidden = false;
  fin.querySelectorAll('.rl-win').forEach(b => { b.disabled = !me || rlBusy; });
}

/** 수기작성 표시는 적은 사람이나 관리자가 지울 수 있다 (서버도 같은 자리에서 본다) */
function rlCanUnmark(p) {
  if (!me || !p.manual) return false;
  return p.manual.by === me.handle || canStaff();
}

/** 수기작성 사유를 묻는다. 비우면 그만둔다. */
function rlAskReason(which) {
  const v = prompt(
    `${which}이 판은 리폿 탭에 손으로 썼다고 표시합니다.\n`
    + `점수는 건드리지 않습니다 — 여기서 또 올려 두 번 들어가는 것을 막는 표시입니다.\n\n`
    + `사유를 적어주세요 (예: 중간에 인원 변경)`, '중간에 인원 변경');
  if (v == null) return null;
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s) { showToast('사유를 적어주세요'); return null; }
  if (s.length > 100) { showToast('사유는 100자까지 쓸 수 있습니다'); return null; }
  return s;
}

/* ---- 서버에 묻기 ---- */

async function rlGo() {
  if (rlBusy || rlSpinning) return;
  const entries = rlEntries();
  if (entries.length !== rlNeed()) return;

  rlBusy = true;
  renderRlPick();
  try {
    const r = await apiPost('/api/match', {
      action: 'host', teams: rlTeamCount, entries,
    });
    rlDraw = r.draw;
    rlBusy = false;
    rlSpinning = true;
    renderRlPick();
    rlStagePre(rlDraw);
    document.getElementById('rlStage').scrollIntoView({ behavior: 'smooth', block: 'start' });

    const slow = window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 판을 모두 한꺼번에 돌린다 — 팀이 나뉘는 것과 호스트가 정해지는 것이 한 장면이다
    for (const t of rlDraw.teams) rlSpinTo(t.name, rlWheel[t.name], t.order[0], slow);
    // 애니메이션 끝 신호가 오지 않아도(화면이 가려졌다거나) 멈춘 채 남지 않도록
    clearTimeout(rlTimer);
    rlTimer = setTimeout(rlStagePost, (slow ? 600 : RL_SPIN_MS) + 400);

    loadRlLog(1);
  } catch (e) {
    rlBusy = false;
    renderRlPick();
    showToast('뽑기 실패: ' + e.message);
  }
}

async function rlReport(i, winner) {
  if (!rlDraw || rlBusy) return;
  const p = rlDraw.pairs[i];
  if (!p || p.result) return;
  const size = (name) => ((rlDraw.teams.find(t => t.name === name) || { order: [] }).order.length);
  const which = rlDraw.pairs.length > 1 ? `${i + 1}경기 · ` : '';
  if (!confirm(`${which}${winner} Team 승리로 기록합니다.\n${size(p.a)}:${size(p.b)} · 점수가 바로 반영되고 되돌리려면 취소해야 합니다.\n계속할까요?`)) return;

  rlBusy = true;
  rlShowResult(i);
  try {
    const r = await apiPost('/api/match', { action: 'hostResult', id: rlDraw.id, pair: i, winner });
    if (r && r.noScore && r.noScore.length) showToast(noScoreText(r.noScore));
    rlDraw = {
      ...rlDraw,
      pairs: rlDraw.pairs.map((x, k) => k !== i ? x
        : { ...x, result: winner, by: me.handle, at: Date.now() }),
    };
    rlBusy = false;
    rlShowResult(i);
    showToast(`${which}${winner} Team 승리로 기록했습니다`);
    await Promise.all([
      loadState().then(() => { renderStanding(); renderTop5(); }),
      loadRlLog(1),
    ]);
    renderRoulette();
  } catch (e) {
    rlBusy = false;
    rlShowResult(i);
    showToast('기록 실패: ' + e.message);
  }
}

/* ---- 기록 ---- */

async function loadRlLog(page) {
  if (page) rlLogPage = page;
  try {
    rlLogData = await apiGet(`/api/match?host=1&page=${rlLogPage}`);
  } catch {
    rlLogData = null;
  }
  renderRlLog();
}

/**
 * 기록 한 줄의 경기 결과 칸.
 *
 * 돌려만 놓고 창을 닫으면 '이번 판' 화면이 사라져, 리폿 탭에서 손으로 다시
 * 체크해야 했다. 나눠준 팀이 여기 그대로 적혀 있으니 여기서 바로 올린다.
 * 로그인한 사람에게만 단추가 보인다 — 서버도 같은 자리에서 막는다.
 */
function rlLogResult(r, p, i, many) {
  const head = many ? `${i + 1}경기 ` : '';
  if (p.result) {
    return `<span class="rl-log-res">${head}${esc(p.result)} Team 승리`
      + `${p.by ? ` · ${esc(p.by)}` : ''}</span>`;
  }
  if (p.manual) {
    return `<span class="rl-log-res manual">${head}수기작성`
      + ` · ${esc(p.manual.reason || '')}`
      + `${p.manual.by ? ` · ${esc(p.manual.by)}` : ''}</span>`
      + (rlCanUnmark(p)
          ? `<button type="button" class="rl-log-undo" data-draw="${r.id}" data-pair="${i}"
               data-unmark="1">표시 지우기</button>`
          : '');
  }
  if (!me) return `<span class="rl-log-res wait">${head}결과 미등록</span>`;
  return `<span class="rl-log-res wait">${head}결과 미등록</span>`
    + [p.a, p.b].map(name =>
        `<button type="button" class="rl-log-win" data-draw="${r.id}" data-pair="${i}"
           data-win="${esc(name)}">${esc(name)} Team 승리</button>`).join('')
    + `<button type="button" class="rl-log-win rl-log-manual" data-draw="${r.id}" data-pair="${i}"
         data-manual="1">수기작성</button>`;
}

/**
 * 잘못 돌린 판을 없애는 단추 (관리자).
 *
 * 결과를 올린 판에는 안 보인다 — 그 경기와 점수는 리폿에 남아 있어서, 여기서
 * 지우면 순위가 왜 그런지 설명할 길이 없어진다. 서버도 같은 자리에서 막는다.
 */
function rlVoidBtn(r) {
  if (!canStaff()) return '';
  if (r.pairs.some(p => p.result)) return '';
  return `<button type="button" class="rl-log-void" data-rlvoid="${r.id}">이 판 무효</button>`;
}

function renderRlLog() {
  const box = document.getElementById('rlLog');
  const empty = document.getElementById('rlLogEmpty');
  if (!box || !empty) return;
  const d = rlLogData;
  const rows = (d && d.draws) || [];
  empty.hidden = rows.length > 0;

  // 적힌 차례가 곧 호스트 순번이다. 1순위가 못 잡았을 때 누가 맡았는지 보려면 이게 있어야 한다.
  const team = (t, first) =>
    `<div><b>${t.name} Team</b> `
    + t.order.map((h, i) => `<span class="rl-log-ord">${i + 1}.</span>${esc(h)}`).join(' ')
    + `${first ? ' <span class="first">(선호스트)</span>' : ''}</div>`;

  box.innerHTML = rows.map(r => {
    const by = (name) => r.teams.find(t => t.name === name);
    const many = r.pairs.length > 1;
    return `<div class="rl-log-row">
      <div class="rl-log-top">
        <span class="rl-log-size">${r.pairs.map(p =>
          `${(by(p.a) || { order: [] }).order.length}:${(by(p.b) || { order: [] }).order.length}`
        ).join(' · ')}${many ? ` · ${r.teams.length}팀` : ''}</span>
        <span class="rl-log-host">${r.pairs.map(p =>
          `${esc(p.a)} <b>${esc((by(p.a) || { order: [] }).order[0] || '')}</b>`
          + `${p.first === p.a ? ' <span class="first">(선)</span>' : ''}`
          + ` vs ${esc(p.b)} <b>${esc((by(p.b) || { order: [] }).order[0] || '')}</b>`
          + `${p.first === p.b ? ' <span class="first">(선)</span>' : ''}`).join(' &nbsp;/&nbsp; ')}</span>
        <span class="rl-log-when">${esc(formatDateTime(r.ts))} · ${esc(r.by)}</span>
      </div>
      <div class="rl-log-team">
        ${r.teams.map(t => team(t, r.pairs.some(p => p.first === t.name))).join('')}
      </div>
      ${rlPinNote(r)}
      ${r.pairs.map((p, i) => rlLogResult(r, p, i, many)).join(' ')}
      ${rlVoidBtn(r)}
    </div>`;
  }).join('');

  const wipe = document.getElementById('rlLogWipe');
  // 뽑기 기록을 통째로 지우는 단추다. 되돌릴 수 없으니 리더·웹마스터에게만 보인다.
  if (wipe) wipe.hidden = !isAdmin() || !(d && d.total > 0);

  const pages = (d && d.pages) || 1;
  const total = (d && d.total) || 0;
  const per = (d && d.per) || 10;
  renderPager('rlPager', 'rlpage', total, pages, rlLogPage, (rlLogPage - 1) * per, rows.length, '건');
}

/**
 * 그 판에서 같은 팀으로 묶어둔 짝이 있었으면 기록 줄에 적는다.
 *
 * 묶는 기능 자체는 걷어냈다(2026-11-13). 그래도 이 자리는 남겨 둔다 —
 * 그날 묶여서 돌아간 판이 기록에 남아 있고, 나중에 보는 사람이 그 판만
 * 왜 다른지 알 수 있어야 한다.
 */
function rlPinNote(r) {
  if (!r.pinned || !r.pinned.length) return '';
  const txt = r.pinned.map(p => p.map(esc).join(' + ')).join(' · ');
  return `<div class="rl-tied">같은 팀으로 묶음 · ${txt}</div>`;
}

/**
 * 기록 줄에서 바로 결과를 올린다.
 *
 * '이번 판' 화면과 같은 길(hostResult)을 쓰므로 점수도 똑같이 들어간다.
 * 다만 경기 일시는 **올리는 지금**으로 찍힌다 — 손으로 리폿을 쓸 때와 같다.
 * 달을 넘겨 올리면 이번 달 경기로 들어가니, 늦었으면 그 점을 알려준다.
 */
async function rlReportFromLog(btn) {
  const id = Number(btn.dataset.draw);
  const pair = Number(btn.dataset.pair);
  const winner = btn.dataset.win;
  const row = (rlLogData && rlLogData.draws || []).find(d => d.id === id);
  if (!row) return;
  const p = row.pairs[pair];
  if (!p || p.result) return;

  const size = (name) => ((row.teams.find(t => t.name === name) || { order: [] }).order.length);
  const which = row.pairs.length > 1 ? `${pair + 1}경기 · ` : '';
  const late = new Date(row.ts).getMonth() !== new Date().getMonth();
  if (!confirm(`${which}${winner} Team 승리로 기록합니다.\n`
    + `${size(p.a)}:${size(p.b)} · ${formatDateTime(row.ts)} 에 나눈 판입니다.\n`
    + (late ? '\n※ 달이 바뀌었습니다. 경기 일시는 오늘로 찍혀 이번 달 성적에 들어갑니다.\n' : '')
    + `\n점수가 바로 반영되고 되돌리려면 취소해야 합니다. 계속할까요?`)) return;

  btn.disabled = true;
  try {
    const r = await apiPost('/api/match', { action: 'hostResult', id, pair, winner });
    if (r && r.noScore && r.noScore.length) showToast(noScoreText(r.noScore));
    await Promise.all([
      loadState().then(() => { renderStanding(); renderTop5(); }),
      loadRlLog(),
    ]);
    showToast(`${which}${winner} Team 승리로 기록했습니다`);
  } catch (e) {
    btn.disabled = false;
    showToast('기록 실패: ' + e.message);
  }
}

/**
 * 기록 줄에서 '수기작성' 으로 표시하거나, 그 표시를 지운다.
 *
 * 점수가 걸려 있지 않아 되돌리기가 싸다 — 잘못 눌렀으면 적은 사람이 바로 지운다.
 */
async function rlManualFromLog(btn, clear) {
  const id = Number(btn.dataset.draw);
  const pair = Number(btn.dataset.pair);
  const row = (rlLogData && rlLogData.draws || []).find(d => d.id === id);
  if (!row) return;
  const p = row.pairs[pair];
  if (!p || p.result) return;

  const which = row.pairs.length > 1 ? `${pair + 1}경기 · ` : '';
  let reason = '';
  if (clear) {
    if (!confirm(`${which}수기작성 표시를 지웁니다.\n다시 '결과 미등록' 으로 돌아갑니다. 계속할까요?`)) return;
  } else {
    reason = rlAskReason(which ? `${which}\n` : '');
    if (!reason) return;
  }

  btn.disabled = true;
  try {
    await apiPost('/api/match', { action: 'hostManual', id, pair, reason, clear: !!clear });
    await loadRlLog();
    showToast(clear ? '수기작성 표시를 지웠습니다' : `${which}수기작성으로 표시했습니다`);
  } catch (e) {
    btn.disabled = false;
    showToast('실패: ' + e.message);
  }
}

/** '이번 판' 화면에서 수기작성 표시를 달거나 지운다 */
async function rlManual(i, clear) {
  if (!rlDraw || rlBusy) return;
  const p = rlDraw.pairs[i];
  if (!p || p.result) return;

  const which = rlDraw.pairs.length > 1 ? `${i + 1}경기 · ` : '';
  let reason = '';
  if (clear) {
    if (!confirm(`${which}수기작성 표시를 지웁니다.\n다시 '결과 미등록' 으로 돌아갑니다. 계속할까요?`)) return;
  } else {
    reason = rlAskReason(which ? `${which}\n` : '');
    if (!reason) return;
  }

  rlBusy = true;
  rlShowResult(i);
  try {
    const r = await apiPost('/api/match', {
      action: 'hostManual', id: rlDraw.id, pair: i, reason, clear: !!clear,
    });
    rlDraw = { ...rlDraw, pairs: r.pairs };
    rlBusy = false;
    rlShowResult(i);
    showToast(clear ? '수기작성 표시를 지웠습니다' : `${which}수기작성으로 표시했습니다`);
    loadRlLog(1);
  } catch (e) {
    rlBusy = false;
    rlShowResult(i);
    showToast('실패: ' + e.message);
  }
}

/**
 * 그 판 하나만 없앤다 (관리자).
 *
 * 지우면 그 판에서 호스트로 뽑혔던 사람이 **오늘 다시 뽑힐 수 있게 된다** —
 * 서버가 오늘 밤(18시 기준) 뽑기 기록을 세어 호스트를 뒤로 밀기 때문이다.
 */
async function rlVoidDraw(btn) {
  const id = Number(btn.dataset.rlvoid);
  const row = (rlLogData && rlLogData.draws || []).find(d => d.id === id);
  if (!row) return;
  const hosts = row.teams.map(t => (t.order || [])[0]).filter(Boolean);
  const tonight = nightStartMs() <= row.ts;
  if (!confirm(`${formatDateTime(row.ts)} 에 나눈 판을 없앱니다.\n`
    + `${row.teams.map(t => `${t.name} ${t.order.length}명`).join(' vs ')}\n\n`
    + `호스트였던 ${hosts.join(' · ')} 님은 `
    + (tonight ? '오늘 다시 뽑힐 수 있게 됩니다.' : '그 날 기록에서 빠집니다.')
    + `\n되돌릴 수 없습니다. 계속할까요?`)) return;

  btn.disabled = true;
  try {
    const r = await apiPost('/api/match', { action: 'hostVoid', id });
    await loadRlLog();
    showToast(`무효 처리했습니다${(r && r.hosts && r.hosts.length)
      ? ` · ${r.hosts.join(' · ')} 님 호스트 다시 가능` : ''}`);
  } catch (e) {
    btn.disabled = false;
    showToast('무효 실패: ' + e.message);
  }
}

/** 오늘 밤의 시작(18시). 서버의 nightStart() 와 같은 셈이다. */
function nightStartMs(ms = Date.now()) {
  const KST = 9 * 60 * 60 * 1000;
  const edge = 18 * 60 * 60 * 1000;
  return Math.floor((ms + KST - edge) / 86400000) * 86400000 + edge - KST;
}

/**
 * 뽑기 기록을 통째로 비운다 (관리자).
 *
 * 되돌릴 수 없고, 결과까지 올린 경기가 있으면 그 경기는 리폿에 그대로 남는다 —
 * 점수를 되돌리는 것은 리폿에서 따로 취소해야 하는 일이라 여기서 하지 않는다.
 * 모르고 지우면 순위가 왜 그런지 설명할 길이 없어지므로 미리 알린다.
 */
async function rlWipeLog() {
  const d = rlLogData;
  if (!d || !d.total) return;
  const done = (d.draws || []).filter(r => r.pairs.some(p => p.result)).length;

  let ask = `뽑기 기록 ${d.total}건을 모두 지웁니다. 되돌릴 수 없습니다.\n계속할까요?`;
  if (done) {
    ask = `뽑기 기록 ${d.total}건을 모두 지웁니다. 되돌릴 수 없습니다.\n\n`
      + `※ 결과까지 올린 경기가 섞여 있습니다. 그 경기와 점수는 리폿에 그대로 남습니다 —\n`
      + `   점수를 되돌리려면 리폿(수기등록)에서 해당 경기를 따로 취소해야 합니다.\n\n계속할까요?`;
  }
  if (!confirm(ask)) return;

  try {
    const r = await apiPost('/api/match', { action: 'hostClear', expect: d.total });
    await loadRlLog(1);
    showToast(`뽑기 기록 ${r.removed}건을 지웠습니다`
      + (r.withResult ? ` · 그중 ${r.withResult}건은 경기 기록이 리폿에 남아 있습니다` : ''));
  } catch (e) {
    showToast('삭제 실패: ' + e.message);
  }
}

/* ---- 묶기 ---- */

function initRouletteEvents() {
  rlPicked = new Set(rlReadJson(RL_PICK_KEY));
  const savedTeams = Number(readKey(RL_TEAMS_KEY));
  if (RL_TEAM_OPTIONS.includes(savedTeams)) rlTeamCount = savedTeams;
  const saved = Number(readKey(RL_SIZE_KEY));
  if (rlTotals(rlTeamCount).includes(saved)) rlTotal = saved;

  const teamsBox = document.getElementById('rlTeams');
  if (teamsBox) teamsBox.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-teams]');
    if (!btn || rlSpinning || rlBusy) return;
    rlTeamCount = Number(btn.dataset.teams);
    // 팀 수를 바꾸면 고를 수 있는 머릿수도 달라진다. 못 고르는 값이면 가장 가까운 값으로.
    if (!rlTotals(rlTeamCount).includes(rlTotal)) {
      const can = rlTotals(rlTeamCount);
      rlTotal = can.reduce((a, c) => Math.abs(c - rlTotal) < Math.abs(a - rlTotal) ? c : a, can[0]);
      writeKey(RL_SIZE_KEY, String(rlTotal), true);
    }
    writeKey(RL_TEAMS_KEY, String(rlTeamCount), true);
    renderRoulette();
  });

  const sizes = document.getElementById('rlSizes');
  if (sizes) sizes.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-size]');
    if (!btn || rlSpinning || rlBusy) return;
    rlTotal = Number(btn.dataset.size);
    writeKey(RL_SIZE_KEY, String(rlTotal), true);
    renderRoulette();
  });

  const list = document.getElementById('rlList');
  if (list) list.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || el.type !== 'checkbox') return;
    if (el.checked) rlPicked.add(el.value); else rlPicked.delete(el.value);
    rlSavePicked();
    // 정원이 찼는지에 따라 남은 칸이 잠기므로 명단도 다시 그린다
    renderRoulette();
  });

  const search = document.getElementById('rlSearch');
  if (search) search.addEventListener('input', renderRlList);

  const none = document.getElementById('rlNone');
  if (none) none.addEventListener('click', () => {
    rlPicked.clear();
    rlSavePicked();
    renderRoulette();
  });

  const go = document.getElementById('rlGo');
  if (go) go.addEventListener('click', rlGo);

  // 결과 버튼과 판은 돌릴 때마다 새로 지으므로 바깥에서 한 번만 받는다
  const stage = document.getElementById('rlMatches');
  if (stage) {
    stage.addEventListener('click', (e) => {
      const un = e.target.closest('.rl-log-undo');
      if (un && !un.disabled) return rlManual(Number(un.dataset.unmark), true);
      const btn = e.target.closest('.rl-win');
      if (!btn || btn.disabled) return;
      const box = btn.closest('.rl-finish');
      if (btn.dataset.manual) return rlManual(Number(box.dataset.pair), false);
      rlReport(Number(box.dataset.pair), btn.dataset.win);
    });
    // 판이 멈추면 이름을 적는다. 모두 같이 출발했으므로 처음 끝나는 하나면 된다.
    stage.addEventListener('transitionend', (e) => {
      if (e.target && e.target.id && e.target.id.startsWith('rlSpin')) rlStagePost();
    });
  }

  const share = document.getElementById('rlShareBtn');
  if (share) share.addEventListener('click', rlShare);

  const refresh = document.getElementById('rlLogRefresh');
  if (refresh) refresh.addEventListener('click', () => loadRlLog(1));

  const log = document.getElementById('rlLog');
  if (log) log.addEventListener('click', (e) => {
    const vd = e.target.closest('.rl-log-void');
    if (vd && !vd.disabled) return rlVoidDraw(vd);
    const un = e.target.closest('.rl-log-undo');
    if (un && !un.disabled) return rlManualFromLog(un, true);
    const btn = e.target.closest('.rl-log-win');
    if (!btn || btn.disabled) return;
    if (btn.dataset.manual) return rlManualFromLog(btn, false);
    rlReportFromLog(btn);
  });

  const wipe = document.getElementById('rlLogWipe');
  if (wipe) wipe.addEventListener('click', rlWipeLog);

  bindPager('rlPager', 'rlpage', n => { rlLogPage = n; }, () => loadRlLog());
}


/* ---------- 사다리 타기 ----------
 *
 * 경기가 돌아가는 중에 뒤늦게 두세 사람이 들어오면 어느 팀에 넣을지가
 * 매번 말이 된다. 그때 쓰는 자리다.
 *
 * 사다리는 꾸밈이 아니라 뽑는 방법 그 자체다. 가로줄을 긋는 것도, 따라
 * 내려가 어느 칸에 닿는지 읽는 것도 서버가 한다. 화면은 서버가 보낸
 * 가로줄을 그대로 그리고 그 길을 덧그릴 뿐이다 — 화면이 다시 계산하면
 * 둘이 어긋날 수 있고, 그러면 '눈으로 따라가 확인할 수 있다'는 말이
 * 거짓이 된다.
 */

/** api/match.js 의 LADDER_SIZES 와 같아야 한다. */
const LD_SIZES = [2, 4, 6, 8];
const LD_PICK_KEY = 'r6-ladder-pick';
const LD_SIZE_KEY = 'r6-ladder-size';

let ldSize = 2;
let ldPicked = new Set();
let ldDraw = null;        // 지금 화면에 올라와 있는 사다리
let ldBusy = false;       // 서버에 묻는 중
let ldLogPage = 1;
let ldLogData = null;

function ldSavePicked() { writeKey(LD_PICK_KEY, JSON.stringify([...ldPicked]), true); }

/** 체크해둔 사람 중 지금도 명단에 있는 사람만 — 탈퇴한 사람은 빠진다 */
function ldEntries() {
  return rlRanked().filter(p => ldPicked.has(p.handle)).map(p => p.handle);
}

/** 화면에 보여줄 사람 — 검색어가 있으면 거기 걸리는 사람만 */
function ldShown() {
  const el = document.getElementById('ldSearch');
  const term = (el ? el.value : '').trim().toLowerCase();
  const all = rlRanked();
  if (!term) return all;
  return all.filter(p => p.handle.toLowerCase().includes(term)
    || String(p.clan || '').toLowerCase().includes(term));
}

function renderLdSizes() {
  const box = document.getElementById('ldSizes');
  if (!box) return;
  box.innerHTML = LD_SIZES.map(n =>
    `<button type="button" class="rl-size${n === ldSize ? ' on' : ''}" data-ldsize="${n}"
       aria-pressed="${n === ldSize}">${n}명<span class="rl-size-n">${n / 2}:${n / 2}</span></button>`
  ).join('');
}

function renderLdList() {
  const list = document.getElementById('ldList');
  if (!list) return;
  // 한 명 체크할 때마다 명단을 다시 지으므로, 그대로 두면 43명 목록이
  // 매번 맨 위로 튀어 올라 여덟 명을 고르기가 괴롭다. 보던 자리를 지킨다.
  const keepScroll = list.scrollTop;
  const shown = ldShown();
  const rank = new Map(rlRanked().map((p, i) => [p.handle, i + 1]));
  const n = ldEntries().length;
  const full = n >= ldSize;
  list.innerHTML = shown.length
    ? shown.map(p => {
        const on = ldPicked.has(p.handle);
        // 정원이 찼으면 더 고르지 못하게 막는다 — 눌러본 뒤 거절당하지 않도록
        const off = !on && full;
        return `<label class="check-item${off ? ' full' : ''}">
          <input type="checkbox" value="${esc(p.handle)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}>
          <span>${esc(p.handle)}</span> <span class="clan-mini">${esc(p.clan)}</span>
          <span class="rl-rk">${rank.get(p.handle)}위 · ${p.point}점</span>
        </label>`;
      }).join('')
    : '<div class="rl-empty">찾는 아이디가 없습니다.</div>';
  list.scrollTop = keepScroll;
}

/** 고르는 화면 전체 */
function renderLadder() {
  const n = ldEntries().length;

  const cnt = document.getElementById('ldCount');
  if (cnt) { cnt.textContent = `${n} / ${ldSize}명`; cnt.classList.toggle('on', n > 0); }

  const clear = document.getElementById('ldNone');
  if (clear) { clear.hidden = !n; clear.textContent = `✕ 전체 해제 ${n}명`; }

  const note = document.getElementById('ldNote');
  if (note) {
    note.textContent =
      !isLoggedIn() ? '로그인하면 사다리를 탈 수 있습니다.'
      : n === ldSize ? `${ldSize}명을 ${ldSize / 2}:${ldSize / 2} 로 나눕니다.`
      : n < ldSize   ? `${ldSize - n}명 더 고르세요.`
      : `${n - ldSize}명이 많습니다 — 인원을 다시 고르거나 체크를 지우세요.`;
  }

  const go = document.getElementById('ldGo');
  if (go) {
    go.disabled = ldBusy || !isLoggedIn() || n !== ldSize;
    go.textContent = ldBusy ? '타는 중…' : '사다리 타기';
  }

  renderLdSizes();
  renderLdList();
}

/**
 * 사다리를 그린다.
 *
 * 세로줄은 사람 수만큼, 가로줄은 서버가 보낸 자리에만 긋는다. 따라 내려간
 * 길은 미리 다 그려 두고 stroke-dasharray 로 감춰 두었다가 dashoffset 을
 * 0 으로 밀어 차오르게 한다 — 선이 자라는 것처럼 보이지만 실은 처음부터
 * 끝까지 그려져 있다.
 */
function ldRenderSvg(draw, animate) {
  const svg = document.getElementById('ldSvg');
  if (!svg || !draw || !draw.legs.length) return;
  const n = draw.legs.length;
  const rows = draw.rungs.reduce((m, r) => Math.max(m, r[0]), -1) + 1;

  const GAP = n <= 4 ? 96 : 76;    // 세로줄 사이
  const PAD = 56;                  // 위아래 이름 자리
  const STEP = 22;                 // 가로줄 사이
  const EDGE = 48;                 // 좌우 여백
  const W = GAP * (n - 1) + EDGE * 2;
  const H = PAD * 2 + STEP * (rows + 1);
  const x = (c) => EDGE + GAP * c;
  const y = (r) => PAD + STEP * (r + 1);

  const parts = [];
  for (let c = 0; c < n; c++) {
    parts.push(`<line class="ld-leg" x1="${x(c)}" y1="${PAD}" x2="${x(c)}" y2="${H - PAD}"/>`);
  }
  for (const [r, c] of draw.rungs) {
    parts.push(`<line class="ld-rung" x1="${x(c)}" y1="${y(r)}" x2="${x(c + 1)}" y2="${y(r)}"/>`);
  }

  // 위에는 이름, 아래에는 팀표. 팀표도 서버가 섞어 보낸 그대로다.
  draw.legs.forEach((h, i) => {
    const nm = h.length > 10 ? h.slice(0, 9) + '…' : h;
    parts.push(`<text class="ld-name" data-handle="${esc(h)}" x="${x(i)}" y="${PAD - 14}"
      text-anchor="middle">${esc(nm)}<title>${esc(h)}</title></text>`);
  });
  (draw.labels || []).forEach((t, i) => {
    parts.push(`<text class="ld-slot ${String(t).toLowerCase()}" data-slot="${i}"
      x="${x(i)}" y="${H - PAD + 26}" text-anchor="middle">${esc(t)}</text>`);
  });

  // 따라 내려간 길 — 한 사람씩. 걷는 규칙은 서버의 walk() 와 같다.
  //
  // 길을 사다리 위에 그대로 포개면 네 사람의 선이 같은 자리에 겹쳐 서로를
  // 가리고, 사다리 뼈대까지 덮어 버린다. 처음 그려보니 색칠한 미로처럼
  // 보여 누가 어디로 갔는지 따라갈 수가 없었다. 그래서 사람마다 길을 조금씩
  // 어긋나게 그린다 — 겹치는 구간에서도 선이 나란히 서서 둘 다 보인다.
  const SHIFT = n <= 4 ? 3.4 : 2.6;
  draw.result.forEach((r, k) => {
    const start = draw.legs.indexOf(r.handle);
    if (start < 0) return;
    const off = (k - (draw.result.length - 1) / 2) * SHIFT;
    const px = (c) => x(c) + off;
    const py = (v) => v + off;
    const pts = [[px(start), PAD]];
    let at = start;
    for (let row = 0; row < rows; row++) {
      const right = draw.rungs.some(([rr, cc]) => rr === row && cc === at);
      const left  = draw.rungs.some(([rr, cc]) => rr === row && cc === at - 1);
      if (!right && !left) continue;
      const to = right ? at + 1 : at - 1;
      pts.push([px(at), py(y(row))], [px(to), py(y(row))]);
      at = to;
    }
    pts.push([px(at), H - PAD]);
    const d = pts.map((p, j) => `${j ? 'L' : 'M'} ${p[0]} ${p[1]}`).join(' ');
    parts.push(`<path class="ld-path ${String(r.team).toLowerCase()}" d="${d}"
      data-handle="${esc(r.handle)}"><title>${esc(r.handle)} → ${esc(r.team)} Team</title></path>`);
  });

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  svg.innerHTML = parts.join('');

  svg.querySelectorAll('.ld-path').forEach((el, k) => {
    const len = el.getTotalLength();
    el.style.strokeDasharray = String(len);
    el.style.strokeDashoffset = String(animate ? len : 0);
    if (animate) setTimeout(() => { el.style.strokeDashoffset = '0'; }, 120 + k * 240);
  });
}

/**
 * 길 하나만 밝게 본다.
 *
 * 여덟 명이면 길이 여덟 줄 겹쳐 지나가 누가 어디로 갔는지 눈으로 따라갈 수가
 * 없다. 이름을 짚으면 그 사람 길만 남기고 나머지를 죽인다 — 그래야 '눈으로
 * 따라가 확인할 수 있다'는 말이 빈말이 아니게 된다.
 */
let ldOnly = null;      // 눌러서 고정해 둔 사람 (없으면 null)

function ldApplyOnly(handle) {
  const svg = document.getElementById('ldSvg');
  if (!svg) return;
  svg.classList.toggle('only', !!handle);
  const mark = (el) => el.classList.toggle('on', !!handle && el.dataset.handle === handle);
  svg.querySelectorAll('.ld-path').forEach(mark);
  svg.querySelectorAll('.ld-name').forEach(mark);
  document.querySelectorAll('#ldTeams .ld-mem').forEach(mark);

  // 그 사람이 닿은 바닥 칸도 같이 켠다 — 길 끝이 어디인지가 곧 답이다
  const hit = handle && ldDraw
    ? (ldDraw.result.find(r => r.handle === handle) || {}).slot : null;
  svg.querySelectorAll('.ld-slot').forEach(el =>
    el.classList.toggle('on', hit != null && Number(el.dataset.slot) === hit));
}

function ldRenderTeams(draw) {
  const box = document.getElementById('ldTeams');
  if (!box || !draw) return;
  // 칸 번호 순으로 적는다. 그림에서 왼쪽부터 읽는 차례와 같아진다.
  const side = (t) => draw.result.filter(r => r.team === t).sort((a, b) => a.slot - b.slot);
  const one = (t) => `<div class="ld-team">
      <span class="ld-team-n">${t} TEAM</span>
      <div class="ld-roster">${side(t).map(r =>
        `<div class="ld-mem" data-handle="${esc(r.handle)}">
           <span class="ld-ord">${r.slot + 1}번 칸</span>
           <span>${esc(r.handle)}</span>
         </div>`).join('')}</div>
    </div>`;
  box.innerHTML = one('A') + one('B');
}

async function ldGo() {
  if (ldBusy) return;
  const entries = ldEntries();
  if (entries.length !== ldSize) return;
  ldBusy = true;
  renderLadder();
  try {
    const r = await apiPost('/api/match', { action: 'ladder', entries });
    ldDraw = r.draw;
    const stage = document.getElementById('ldStage');
    if (stage) stage.hidden = false;
    const when = document.getElementById('ldWhen');
    if (when) when.textContent = `${formatDateTime(ldDraw.ts)} · ${ldDraw.by} 님이 탐`;

    ldOnly = null;
    const still = window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ldRenderSvg(ldDraw, !still);
    ldRenderTeams(ldDraw);
    if (stage) stage.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // 다음 사람들을 다시 고를 수 있게 체크를 비운다
    ldPicked.clear();
    ldSavePicked();
    loadLdLog(1);
  } catch (e) {
    showToast(e.message);
  } finally {
    ldBusy = false;
    renderLadder();
  }
}

/* ---- 기록 ---- */

async function loadLdLog(page) {
  if (page) ldLogPage = page;
  try {
    ldLogData = await apiPost('/api/match', { action: 'ladderLog', page: ldLogPage });
  } catch {
    ldLogData = null;
  }
  renderLdLog();
}

function renderLdLog() {
  const box = document.getElementById('ldLog');
  const empty = document.getElementById('ldLogEmpty');
  if (!box || !empty) return;
  const d = ldLogData;
  const rows = (d && d.draws) || [];
  empty.hidden = rows.length > 0;

  box.innerHTML = rows.map(r => {
    const side = (t) => r.result.filter(x => x.team === t).map(x => esc(x.handle)).join(', ');
    return `<div class="rl-log-row">
      <div class="rl-log-top">
        <span class="rl-log-size">${r.legs.length}명 · ${r.legs.length / 2}:${r.legs.length / 2}</span>
        <span class="rl-log-when">${esc(formatDateTime(r.ts))} · ${esc(r.by)}</span>
      </div>
      <div class="ld-log-res${r.voidedAt ? ' ld-void' : ''}">
        <b>A</b> ${side('A') || '-'} &nbsp;·&nbsp; <b>B</b> ${side('B') || '-'}
      </div>
      ${r.voidedAt
        ? `<div class="foot-note" style="margin:var(--sp-2) 0 0;">무효로 함 · ${esc(r.voidedBy || '')}</div>`
        : (canStaff()
            ? `<button type="button" class="rl-log-void" data-ldvoid="${r.id}">이 사다리 무효</button>`
            : '')}
    </div>`;
  }).join('');

  const pages = (d && d.pages) || 1;
  const total = (d && d.total) || 0;
  const per = (d && d.per) || 10;
  renderPager('ldPager', 'ldpage', total, pages, ldLogPage, (ldLogPage - 1) * per, rows.length, '건');
}

/** 잘못 탄 사다리를 무효로 — 줄은 지우지 않고 표시만 남긴다. */
async function ldVoid(btn) {
  if (!confirm('이 사다리를 무효로 합니다.\n기록은 지워지지 않고 무효 표시만 남습니다.\n계속하시겠습니까?')) return;
  btn.disabled = true;
  try {
    await apiPost('/api/match', { action: 'ladderVoid', id: Number(btn.dataset.ldvoid) });
    await loadLdLog();
    showToast('무효로 했습니다.');
  } catch (e) {
    btn.disabled = false;
    showToast(e.message);
  }
}

function initLadderEvents() {
  ldPicked = new Set(rlReadJson(LD_PICK_KEY));
  const saved = Number(readKey(LD_SIZE_KEY));
  if (LD_SIZES.includes(saved)) ldSize = saved;

  const sizes = document.getElementById('ldSizes');
  if (sizes) sizes.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ldsize]');
    if (!btn || ldBusy) return;
    ldSize = Number(btn.dataset.ldsize);
    writeKey(LD_SIZE_KEY, String(ldSize), true);
    // 인원을 줄였으면 넘치는 체크는 앞에서부터 남기고 떨어낸다
    const keep = ldEntries().slice(0, ldSize);
    ldPicked = new Set(keep);
    ldSavePicked();
    renderLadder();
  });

  const list = document.getElementById('ldList');
  if (list) list.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || el.type !== 'checkbox') return;
    if (el.checked) ldPicked.add(el.value); else ldPicked.delete(el.value);
    ldSavePicked();
    // 정원이 찼는지에 따라 남은 칸이 잠기므로 명단도 다시 그린다
    renderLadder();
  });

  const search = document.getElementById('ldSearch');
  if (search) search.addEventListener('input', renderLdList);

  const none = document.getElementById('ldNone');
  if (none) none.addEventListener('click', () => {
    ldPicked.clear();
    ldSavePicked();
    renderLadder();
  });

  const go = document.getElementById('ldGo');
  if (go) go.addEventListener('click', ldGo);

  const ldShareB = document.getElementById('ldShareBtn');
  if (ldShareB) ldShareB.addEventListener('click', ldShare);

  // 이름을 짚으면 그 길만, 누르면 고정. 결과 칸은 탈 때마다 새로 지으므로
  // 바깥 테두리에서 한 번만 받는다.
  const stage = document.getElementById('ldStage');
  if (stage) {
    const who = (el) => (el && el.closest ? el.closest('[data-handle]') : null);
    stage.addEventListener('click', (e) => {
      const t = who(e.target);
      if (!t) return;
      ldOnly = ldOnly === t.dataset.handle ? null : t.dataset.handle;
      ldApplyOnly(ldOnly);
    });
    stage.addEventListener('pointerover', (e) => {
      if (ldOnly) return;
      const t = who(e.target);
      if (t) ldApplyOnly(t.dataset.handle);
    });
    // 자식 요소 사이를 지날 때도 pointerout 이 뜬다. 옮겨간 곳을 보고 정한다.
    stage.addEventListener('pointerout', (e) => {
      if (ldOnly) return;
      const t = who(e.relatedTarget);
      ldApplyOnly(t ? t.dataset.handle : null);
    });
  }

  const refresh = document.getElementById('ldLogRefresh');
  if (refresh) refresh.addEventListener('click', () => loadLdLog(1));

  const log = document.getElementById('ldLog');
  if (log) log.addEventListener('click', (e) => {
    const vd = e.target.closest('[data-ldvoid]');
    if (vd && !vd.disabled) ldVoid(vd);
  });

  bindPager('ldPager', 'ldpage', n => { ldLogPage = n; }, () => loadLdLog());
}


/* ---------- 이벤트 (1:1 대회) ----------
 *
 * 체크한 사람들로 단판 토너먼트를 돌린다. 이름을 누르면 그 사람이 올라간다.
 *
 * 대진표는 **화면에서 짓지 않는다.** 서버가 첫 줄 자리와 고른 승자만 들고
 * 있다가 회전 전체를 세어 보내준다(api/tournament.js). 화면이 따로 세면
 * 둘이 어긋날 수 있고, 어긋나면 눈에 보이는 대진표와 서버가 아는 대진표가
 * 다른 채로 결과가 쌓인다.
 */

const EV_PICK_KEY = 'r6-event-pick';

let evPicked = new Set();
let evData = null;        // 서버가 보낸 지금 대회 (없으면 null)
let evBusy = false;
let evForcePick = false;  // 대진표가 있어도 '참가자 다시 고르기'를 연 상태
let evGroupsTouched = false;  // 조 나누기를 손으로 고쳤는가

function evSavePicked() { writeKey(EV_PICK_KEY, JSON.stringify([...evPicked]), true); }

/** 체크해둔 사람 중 지금도 명단에 있는 사람만 */
function evEntries() {
  return rlRanked().filter(p => evPicked.has(p.handle)).map(p => p.handle);
}

function evShown() {
  const el = document.getElementById('evSearch');
  const term = (el ? el.value : '').trim().toLowerCase();
  const all = rlRanked();
  if (!term) return all;
  return all.filter(p => p.handle.toLowerCase().includes(term)
    || String(p.clan || '').toLowerCase().includes(term));
}

/** 대진표를 짜고 지우는 일은 리더·웹마스터만 */
/** 본선 방식을 손으로 골랐나 — 골랐으면 조 나누기가 바뀌어도 안 건드린다 */
let evFormatTouched = false;

function evCanMake() { return isAdmin(); }
/** 결과를 적고 되돌리는 일은 관리자 이상 */
function evCanPick() { return canStaff(); }

function renderEvList() {
  const list = document.getElementById('evList');
  if (!list) return;
  const keep = list.scrollTop;
  const shown = evShown();
  list.innerHTML = shown.length
    ? shown.map(p => `<label class="check-item">
        <input type="checkbox" value="${esc(p.handle)}" ${evPicked.has(p.handle) ? 'checked' : ''}>
        <span>${esc(p.handle)}</span> <span class="clan-mini">${esc(p.clan)}</span>
      </label>`).join('')
    : '<div class="rl-empty">찾는 아이디가 없습니다.</div>';
  list.scrollTop = keep;
}

/**
 * 인원을 조로 나눈다. api/tournament.js 의 evSplit 과 같아야 한다.
 *
 * 조 크기도 조 개수도 2의 제곱이면 부전승이 생기지 않는다 —
 * 26 = 8+8+8+2 이면 조마다 한 명씩 넷이 남고, 그 넷이 준결승·결승을 한다.
 */
function evSplit(n) {
  if (n < 2) return null;
  const parts = [];
  for (let b = 1; b <= n; b <<= 1) if (n & b) parts.push(b);
  let k = 1;
  while (k < parts.length) k *= 2;
  while (parts.length < k) {
    parts.sort((a, b) => b - a);
    const big = parts.shift();
    if (big < 2) return null;
    parts.push(big / 2, big / 2);
  }
  return parts.sort((a, b) => b - a);
}

/** 적어 넣은 조 나누기를 읽는다. '8/8/8/2' · '8 8 8 2' 둘 다 받는다. */
function evReadGroups() {
  const el = document.getElementById('evGroups');
  const raw = (el ? el.value : '').trim();
  if (!raw) return null;
  const parts = raw.split(/[^0-9]+/).filter(Boolean).map(Number);
  return parts.length ? parts : null;
}

const evPow2 = (v) => Number.isInteger(v) && v >= 1 && (v & (v - 1)) === 0;

/**
 * 지금 적힌 조 나누기가 쓸 수 있는 값인지. api/tournament.js 의 evGroupsOk 와 같다.
 * 되돌려주는 것은 [문제, 안내] — 문제가 null 이면 만들 수 있다.
 */
function evGroupCheck(groups, n) {
  if (!groups) return ['조를 나눠주세요.', ''];
  if (!evPow2(groups.length)) {
    return [`조 개수는 1·2·4·8… 이어야 합니다 (지금 ${groups.length}조).`, ''];
  }
  for (const g of groups) {
    if (!evPow2(g)) return [`조 인원은 1·2·4·8·16… 이어야 합니다 (${g}명짜리 조).`, ''];
  }
  const sum = groups.reduce((a, b) => a + b, 0);
  if (sum !== n) return [`조를 더하면 ${sum}명인데 고른 사람은 ${n}명입니다.`, ''];

  const byes = groups.filter(g => g === 1).length;
  const deep = groups.map(g => Math.log2(g) + Math.log2(groups.length));
  const lo = Math.min(...deep), hi = Math.max(...deep);
  const games = n - 1 - byes;
  return [null,
    `${groups.join(' + ')} = ${n}명 · ${games}경기 · 우승까지 `
    + (lo === hi ? `${lo}판` : `${lo}~${hi}판`)
    + (byes ? ` · <b>부전승 ${byes}명</b> (홀수라 한 명은 남습니다)` : ' · <b>부전승 없음</b>')];
}

function renderEvPick() {
  const n = evEntries().length;

  const cnt = document.getElementById('evCount');
  if (cnt) { cnt.textContent = `${n}명`; cnt.classList.toggle('on', n > 0); }

  const none = document.getElementById('evNone');
  if (none) { none.hidden = !n; none.textContent = `✕ 전체 해제 ${n}명`; }

  // 고른 사람 수가 바뀌면 조 나누기를 자동으로 다시 적는다 — 손으로 고쳐둔
  // 값이 있으면 건드리지 않는다(evGroupsTouched).
  const box = document.getElementById('evGroups');
  if (box && !evGroupsTouched) {
    const auto = evSplit(n);
    box.value = auto ? auto.join(' / ') : '';
  }
  const groups = evReadGroups();
  const [bad, info] = n >= 2 ? evGroupCheck(groups, n) : ['2명 이상 골라주세요.', ''];

  const gNote = document.getElementById('evGroupNote');
  if (gNote) gNote.innerHTML = n >= 2 ? (bad ? esc(bad) : info) : '';

  // 외대진이 아닌 방식은 조가 넷일 때만 — ASL 은 1경기·2경기가 조별 1위 넷으로
  // 짜이고, 패자부활전은 A-C · B-D 로 짝을 못박아 두었다.
  const fBox = document.getElementById('evFormatBox');
  const four = !!(groups && groups.length === 4 && !bad);
  if (fBox) fBox.hidden = !four;
  // 조 크기가 다르면(8/8/8/2) 외대진은 작은 조가 부전승 두 번을 얻는다.
  // 그래서 패자부활전을 미리 골라둔다 — 손으로 바꾼 뒤에는 건드리지 않는다.
  if (four && !evFormatTouched) {
    const uneven = groups[0] !== groups[groups.length - 1];
    const want = uneven ? 'rep' : 'tree';
    const el = document.querySelector(`input[name="evFormat"][value="${want}"]`);
    if (el) el.checked = true;
  }

  const note = document.getElementById('evNote');
  if (note) {
    note.textContent = !evCanMake() ? '대진표는 리더·웹마스터가 짭니다.'
      : n < 2 ? '2명 이상 골라주세요.'
      : bad ? bad
      : `${n}명으로 짭니다.`;
  }

  const make = document.getElementById('evMake');
  if (make) {
    make.disabled = evBusy || !evCanMake() || n < 2 || !!bad;
    make.textContent = evBusy ? '짜는 중…' : '토너먼트 대진표 만들기';
  }
  renderEvList();
}

/* ---- 대진 나무 그리기 ----
 *
 * 종이 대진표처럼 **자리를 직접 찍는다.** 처음에는 회전마다 칸을 세로로
 * 늘어놓고 CSS 로 가운데를 맞췄는데, 조 나누기가 들어오면서 회전마다 칸
 * 수가 2:1 로 떨어지지 않게 되어(26명이면 12 → 6 → 4) 줄이 어긋났다.
 * 서버가 칸마다 'row'(그 칸이 덮는 잎의 한가운데)를 보내주므로 그 값으로
 * 세로 자리를 잡고, 잇는 선은 직접 그린다 — 경계가 또렷해야 헷갈리지 않는다.
 */
const ASL_GF = 'asl:gf';   // api/tournament.js 와 같아야 한다

/** 본선 방식 이름. api/tournament.js 의 EV_FORMAT_NAME 과 같다. */
const EV_FORMAT_NAME = { tree: '외대진', asl: 'ASL', rep: '패자부활전' };
// '…으로' 와 '…로' 는 받침에 따라 갈린다. 'ASL' 은 글자만 보면 받침이 없지만
// 읽으면 '에스엘' 이라 'ASL로' 가 맞다 — 세어서 고를 수 없으니 적어둔다.
const EV_FORMAT_TO = { tree: '외대진으로', asl: 'ASL로', rep: '패자부활전으로' };

const EV_LEAF = 42;    // 선수 한 자리의 높이
const EV_COL  = 190;   // 회전 한 칸의 폭
const EV_BOX  = 154;   // 경기 상자의 폭
const EV_BOXH = 58;    // 경기 상자의 높이
// 맨 윗 칸 위로 남겨둘 자리. 조 이름표(A조…)가 첫 조에서는 맨 윗 칸 위에
// 붙는데, 16px 만 두었더니 이름표가 위로 밀려 '1회전' 머리글과 겹쳤다.
// 둘째 조부터는 조와 조 사이 빈 자리에 들어가므로 괜찮았다.
const EV_PAD  = 34;

/** 대진표 안에 그린 본선 칸의 머리글. depth 가 음수인 칸들이다. */
const EV_REP_COL = {
  '-1': '패자부활', '-2': '패자부활 결승', '-3': '준결승', '-4': '결승',
};

/** 회전 이름. 왼쪽부터 1회전, 끝에서 둘은 준결승·결승. */
function evRoundName(depth, maxDepth) {
  if (depth === 0) return '결승';
  if (depth === 1) return '준결승';
  return `${maxDepth - depth + 1}회전`;
}

/**
 * 조 안의 회전 이름. 본선이 따로 있는 방식(ASL·패자부활)에서 쓴다.
 *
 * 조로 나누면 맨 오른쪽 칸은 **그 조의 결승**이지 대회의 결승이 아니다.
 * 그래서 '준결승·결승' 을 쓰면 안 된다 — D조는 칸이 하나뿐인데 그 하나가
 * 맨 오른쪽에 서니, 머리글이 '조 1위' 이던 동안 D조가 '3회전에 있다'고
 * 읽혔다. 자리는 맞았고 이름이 틀렸던 것이다.
 */
function evGroupRound(depth, maxDepth, head) {
  if (depth === 0) return head ? '조 결승' : '결승';
  return `${maxDepth - depth + 1}회전`;
}

/** 칸 이름표(기록에 적을 것). '3회전 2경기' 처럼. */
function evLabels(d) {
  const out0 = {};
  if (d.finals) {
    // 패자부활전은 칸 이름에 이미 '패자부활·준결승·결승' 이 들어 있어 '본선'을
    // 덧붙이면 '본선 준결승 1경기' 가 된다. ASL 은 '1경기·승자전' 처럼 짧아서
    // 무엇의 1경기인지 적어줘야 한다.
    const pre = d.finals.kind === 'asl' ? '본선 ' : '';
    for (const st of d.finals.stages) out0[st.id] = `${pre}${st.name}`;
    for (let g = 1; g <= 3; g++) out0[`${ASL_GF}:${g}`] = `본선 결승 ${g}차전`;
  }
  const by = new Map();
  for (const m of d.matches) {
    if (!by.has(m.depth)) by.set(m.depth, []);
    by.get(m.depth).push(m);
  }
  const out = out0;
  for (const [depth, list] of by) {
    list.sort((x, y) => x.row - y.row);
    list.forEach((m, i) => {
      const g = (d.finals && m.group != null) ? `${evGroupName(m.group)}조 ` : '';
      const nm = d.finals ? evGroupRound(depth, d.maxDepth, false)
                          : evRoundName(depth, d.maxDepth);
      out[m.id] = `${g}${nm}${depth === 0 && d.finals ? '' : ` ${i + 1}경기`}`;
    });
  }
  return out;
}

/** 경기 상자 하나 */
function evMatchHtml(m, label) {
  const can = evCanPick() && !!m.a && !!m.b;
  const side = (who, from) => {
    if (!who) {
      // from 은 '1회전 3경기 승자' 처럼 **통째로** 받는다. 예전엔 여기서 ' 승자'를
      // 붙였는데, 패자부활전에는 '패자' 로 내려오는 자리가 있어 그럴 수 없다.
      return `<span class="evt-s wait"><span class="evt-nm">${
        from ? esc(from) : '미정'}</span></span>`;
    }
    const won = m.win === who;
    const lost = !!m.win && !won;
    return `<button type="button" class="evt-s${won ? ' won' : ''}${lost ? ' lost' : ''}"
      ${can ? '' : 'disabled'} title="${esc(who)}"
      data-evwin="${esc(who)}" data-evm="${esc(m.id)}"
      ><span class="evt-nm">${esc(who)}</span></button>`;
  };
  const state = m.win ? 'done' : (m.a && m.b ? 'ready' : 'wait');
  const undo = (m.win && evCanPick())
    ? `<button type="button" class="evt-undo" title="되돌리기 — ${esc(label)}"
        aria-label="되돌리기" data-evundo="1" data-evm="${esc(m.id)}">↺</button>`
    : '';
  return `<div class="evt-m ${state}" style="left:${m.x}px;top:${m.top}px"
    title="${esc(label)}">${undo}${side(m.a, m.aSeat)}${side(m.b, m.bSeat)}</div>`;
}

/**
 * 두 칸을 잇는 꺾은선. 가로 → 세로 → 가로.
 * `on` 이면 이기고 올라간 길이라 빨갛게 긋는다.
 */
function evLink(x1, y1, x2, y2, midX, on, lose) {
  const c = (lose ? ' lose' : '') + (on ? ' on' : '');
  const h = (left, top, w) =>
    `<i class="evt-h${c}" style="left:${left}px;top:${top}px;width:${Math.max(1, w)}px"></i>`;
  const v = (left, top, hh) =>
    `<i class="evt-v${c}" style="left:${left}px;top:${top}px;height:${Math.max(2, hh)}px"></i>`;
  return h(x1, y1, midX - x1)
    + v(midX, Math.min(y1, y2), Math.abs(y2 - y1))
    + h(midX, y2, x2 - midX);
}

/** 대진 나무 전체 */
function evTreeHtml(d) {
  // 왼쪽 끝 상자가 칸 모서리에 붙지 않도록 조금 띄운다
  const EV_X0 = 6;
  // 조 이름을 적을 왼쪽 띠. 조가 하나뿐이면 띠도 필요 없다.
  const GUT = (d.groups || []).length > 1 ? 48 : 0;
  const x = (depth) => EV_X0 + GUT + (d.maxDepth - depth) * EV_COL;
  const y = (row) => EV_PAD + row * EV_LEAF + EV_LEAF / 2;

  // 패자부활전은 **대진표 안에** 그린다(서버가 depth·row 를 같이 보낸다).
  // depth 가 음수라 조 결승 오른쪽 칸으로 저절로 간다.
  const fin = (d.finals && d.finals.inTree) ? d.finals.stages : [];
  const all = d.matches.concat(fin);
  // 우승 칸은 마지막 경기에서 한 칸 더 오른쪽이다. 본선을 따로 두는 방식(ASL)
  // 에서는 조 결승에서 끝나므로 우승 칸이 없다.
  const champ = !d.finals || !!fin.length;
  const minDepth = all.reduce((v, m) => Math.min(v, m.depth), 0);
  const maxRow = all.reduce((v, m) => Math.max(v, m.row), 0);
  // 그 상자까지 들어갈 만큼만 넓힌다 — 어림잡아 잡았더니 우승 상자가 4px 잘렸다.
  const W = EV_X0 + GUT + (d.maxDepth - minDepth + (champ ? 1 : 0)) * EV_COL + EV_BOX + 8;
  const H = Math.round(Math.max(d.n, maxRow + 1) * EV_LEAF + EV_PAD * 2);
  const label = evLabels(d);

  // 이긴 길은 나중에 그린다. 겹치는 자리에서 회색 선 밑에 깔리지 않도록.
  const lines = [];
  const won = [];
  const byId = new Map(all.map(m => [m.id, m]));
  const boxes = [];
  for (const m of all) {
    m.x = x(m.depth);
    m.top = Math.round(y(m.row) - EV_BOXH / 2);
    // 아직 안 정해진 쪽은 **어느 경기에서 올라오는지** 적는다.
    // '올라올 자리' 를 스물다섯 번 똑같이 적어두면 어느 칸이 어느 경기와
    // 이어지는지 선을 따라가야만 알 수 있다. 회전까지 적는 것은 경기 번호가
    // 회전마다 1부터 다시 매겨지기 때문이다 — '3경기 승자' 만으로는
    // 1회전 3경기인지 2회전 3경기인지 알 수 없다. 재어 보니 가장 긴
    // '1회전 12경기 승자'(101px)도 칸(132px)에 들어간다.
    // 본선 칸은 서버가 자리 이름을 통째로 보내준다('A조 결승 패자' 같은 것).
    m.aSeat = m.aFrom || (m.aId ? label[m.aId] + ' 승자' : null);
    m.bSeat = m.bFrom || (m.bId ? label[m.bId] + ' 승자' : null);
    const thisX = m.x;
    const thisY = Math.round(y(m.row));
    // 아이가 '경기'인 쪽만 선을 긋는다. 선수(잎)는 상자 안에 이름으로 들어 있다.
    for (const [cid, lose, mid] of
         [[m.aId, m.aLose, m.aMid], [m.bId, m.bLose, m.bMid]]) {
      if (!cid) continue;
      const c = byId.get(cid);
      if (!c) continue;
      // 올라오는 칸이 꼭 한 칸 왼쪽에 있지는 않다 — 조 결승에서 준결승으로
      // 세 칸을 건너뛰기도 한다. 그 칸의 depth 를 보고 긋는다.
      const cx = x(c.depth) + EV_BOX;
      const cy = Math.round(y(c.row));
      const hot = !!c.win;
      const gap = thisX - cx;
      const at = cx + Math.round(gap * (mid || 0.5));
      // 진 사람이 내려오는 길은 **다른 색**이다. 이긴 길과 같은 빨강으로 그으면
      // 조 결승에서 빨간 선이 둘 나가 어느 쪽이 이긴 길인지 안 보인다.
      (hot ? won : lines).push(evLink(cx, cy, thisX, thisY, at, hot, lose));
    }
    boxes.push(evMatchHtml(m, label[m.id] || ''));
  }

  // 조 이름 — 왼쪽에 **띠로 묶어** 적는다.
  //
  // 처음에는 그 조의 첫 칸 위에 한 줄로 적었는데 두 가지가 어긋났다.
  //   · 이름표를 회전 머리글과 같은 칸에 넣는 바람에 좌표가 26px 밀렸고,
  //     상자(z-index:1)가 이름표를 덮어 **B·C조가 아예 안 보였다**(A조만 보였다).
  //   · 사람 이름 바로 위에 붙어 있어 '이 사람의 조' 처럼 읽혔다.
  // 띠로 두면 어디부터 어디까지가 한 조인지가 길이로 보인다. 자리도 상자와
  // 같은 칸(.evt-body) 안이라 어긋날 일이 없다.
  const bands = [];
  if (GUT) {
    let at = 0;
    (d.groups || []).forEach((sz, i) => {
      const top = Math.round(EV_PAD + at * EV_LEAF);
      const h = Math.round(sz * EV_LEAF);
      at += sz;
      bands.push(`<div class="evt-gband" style="top:${top}px;height:${h}px"
        ><span>${esc(evGroupName(i))}조</span></div>`);
    });
    // 패자부활전은 조가 아니다 — D조 아래에 따로 띠를 두른다.
    if (d.finals && d.finals.inTree && d.finals.repSpan) {
      const top = Math.round(EV_PAD + d.finals.repRow * EV_LEAF);
      const h = Math.round(d.finals.repSpan * EV_LEAF);
      bands.push(`<div class="evt-gband rep" style="top:${top}px;height:${h}px"
        ><span>부활</span></div>`);
    }
  }
  const heads = [];

  // 회전 머리글. 0 보다 아래(음수)는 대진표 안에 그린 본선 칸이다.
  for (let depth = d.maxDepth; depth >= minDepth; depth--) {
    if (!all.some(m => m.depth === depth)) continue;
    const nm = depth < 0 ? (EV_REP_COL[depth] || '')
      : d.finals ? evGroupRound(depth, d.maxDepth, true)
      : evRoundName(depth, d.maxDepth);
    heads.push(`<div class="evt-head" style="left:${x(depth)}px">${esc(nm)}</div>`);
  }
  // 우승 칸. 본선을 아래 칸에 따로 두는 방식(ASL)이면 조 결승에서 끝난다.
  const champX = x(minDepth) + EV_COL;
  const root = champ ? all.find(m => m.depth === minDepth) : null;
  if (root) {
    const ry = Math.round(y(root.row));
    (d.champion ? won : lines).push(
      evLink(x(minDepth) + EV_BOX, ry, champX, ry, x(minDepth) + EV_BOX + 20, !!d.champion));
    boxes.push(`<div class="evt-m evt-champ-box ${d.champion ? 'done' : 'wait'}"
      style="left:${champX}px;top:${Math.round(ry - 26)}px">
      <span class="evt-s ${d.champion ? 'won' : 'wait'}">
        <span class="evt-nm">${esc(d.champion || '미정')}</span></span></div>`);
    heads.push(`<div class="evt-head" style="left:${champX}px">우승</div>`);
  }

  return `<div class="evt-wrap">
    <div class="evt-hint">← 옆으로 밀어서 뒤 회전을 봅니다 →</div>
    <div class="evt-tree" style="width:${W}px;height:${H + 26}px">
      ${heads.join('')}
      <div class="evt-body" style="height:${H}px">${bands.join('')}${lines.join('')}${won.join('')}${boxes.join('')}</div>
    </div>
  </div>`;
}


/* ---- 본선 ----
 *
 * 두 방식이 같은 칸 모양(.ko-row)을 쓴다. 서버가 'finals' 로 칸 목록을 보내고
 * 화면은 그대로 줄로 늘어놓는다 — 어느 방식이든 '이름을 누르면 올라간다' 는
 * 같으므로, 방식마다 그리는 코드를 따로 두지 않는다.
 *
 *   asl — 조별 1위 넷을 다시 추첨해 승자전·패자전·최종전·결승(3판 2선승)
 *   rep — A·B·C조 결승 패자 셋 + D조 1위가 패자부활전 → 준결승 → 결승
 */

/** 조 이름 — A·B·C·D. api/tournament.js 의 evGroupName 과 같다. */
const evGroupName = (i) => String.fromCharCode(65 + i);

/** 본선 칸 하나 */
function evAslRow(st, d) {
  // 결승은 이름을 눌러 정하지 않는다 — 판마다 적고 두 판을 먼저 이기면 끝이다.
  // 한때 결승에도 이름 단추를 달았더니, 눌러도 아무 일이 없거나 서버가 되돌려
  // 보냈다(3판 2선승의 승자는 세어서 나오는 것이지 골라서 정하는 것이 아니다).
  const can = evCanPick() && !!st.a && !!st.b && !st.bo;
  const side = (who, from) => {
    if (!who) {
      return `<span class="ev-s2 wait"><span>${esc(from || '미정')}</span></span>`;
    }
    const won = st.win === who;
    const lost = !!st.win && !won;
    const cls = `ev-s2${won ? ' won' : ''}${lost ? ' lost' : ''}`;
    if (st.bo) return `<span class="${cls}"><span>${esc(who)}</span></span>`;
    return `<button type="button" class="${cls}"
      ${can ? '' : 'disabled'} data-evwin="${esc(who)}" data-evm="${esc(st.id)}"
      ><span>${esc(who)}</span></button>`;
  };
  const state = st.win ? 'done' : (st.a && st.b ? 'ready' : 'wait');
  const tag = st.win ? `<span class="ko-win">${esc(st.win)} 승</span>`
    : (st.a && st.b ? '<span class="ko-tag ready">할 차례</span>'
                    : '<span class="ko-tag">기다리는 중</span>');
  const undo = (st.win && evCanPick() && !st.bo)
    ? `<button type="button" class="btn-mini" data-evundo="1" data-evm="${esc(st.id)}">되돌리기</button>`
    : '';

  return `<div class="ko-row ${state}">
    <div class="ko-head">
      <span class="ko-stage">${esc(st.name)}</span>
      ${st.bo ? '<span class="ko-tag">3판 2선승</span>' : ''}
      ${tag}
      ${undo}
    </div>
    <div class="ko-pair">${side(st.a, st.aFrom)}<div class="ko-vs">vs</div>${side(st.b, st.bFrom)}</div>
    ${st.bo ? evAslBo(st) : ''}
    <div class="ko-note">${esc(st.note || '')}</div>
  </div>`;
}

/** 결승 — 치른 판을 하나씩 적고, 다음 판을 고르게 한다 */
function evAslBo(st) {
  const games = (st.games || []).map((w, i) => {
    const x = evCanPick()
      ? `<button type="button" class="ev-bo-x" title="이 판 지우기"
          data-evundo="1" data-evm="${ASL_GF}:${i + 1}">✕</button>`
      : '';
    return `<span class="ev-bo-g"><i>${i + 1}차전</i>${esc(w)}${x}</span>`;
  }).join('');

  const score = (st.a && st.b)
    ? `<span class="ev-bo-score">${st.wa} : ${st.wb}</span>` : '';

  // 다음 판. 끝났거나 두 사람이 다 안 정해졌으면 없다.
  const next = (st.open && evCanPick())
    ? `<div class="ev-bo-next">
        <span class="ko-tag ready">${st.open}차전</span>
        <button type="button" class="btn-mini" data-evwin="${esc(st.a)}"
          data-evm="${ASL_GF}:${st.open}">${esc(st.a)} 승</button>
        <button type="button" class="btn-mini" data-evwin="${esc(st.b)}"
          data-evm="${ASL_GF}:${st.open}">${esc(st.b)} 승</button>
      </div>`
    : '';

  return `<div class="ev-bo">${score}${games}</div>${next}`;
}

/** 조별 1위가 본선에서 설 자리. 패자부활전은 추첨이 없어 처음부터 정해져 있다. */
const REP_SEAT = ['준결승 1경기', '준결승 1경기', '준결승 2경기', '패자부활 2경기'];

/** 조별 1위 넉 줄 */
function evAslWins(d) {
  const wins = d.groupWins || [];
  const f = d.finals || null;
  const ord = (f && f.order) || null;
  const rep = f && f.kind === 'rep';
  return `<div class="ev-wins">${wins.map((w, i) => {
    // 본선에서 어느 자리로 가는지 — ASL 은 추첨 결과, 패자부활전은 못박혀 있다
    const at = ord ? ord.indexOf(i) : -1;
    const seat = rep ? `<i class="ev-win-s">${REP_SEAT[i] || ''}</i>`
      : at < 0 ? '' : `<i class="ev-win-s">${at < 2 ? '1경기' : '2경기'}</i>`;
    return `<span class="ev-win${w ? ' on' : ''}">
      <span class="ev-win-g">${evGroupName(i)}</span>
      ${w ? `<b>${esc(w)}</b>` : '<span class="wait">아직</span>'}
      ${seat}
    </span>`;
  }).join('')}</div>`;
}

/** 방식마다 다른 머리글·설명 */
const EV_FINALS_TEXT = {
  asl: {
    head: '본선 · ASL',
    how: '조별 1위 넷이 둘씩 붙어 <b>승자전 · 패자전 · 최종전</b>을 치르고, '
       + '승자전 승자와 최종전 승자가 <b>결승 3판 2선승</b>으로 맞붙습니다.',
  },
  rep: {
    head: '본선 · 패자부활전',
    how: '<b>A조 · C조 결승 패자</b>가 붙고 <b>B조 결승 패자 · D조 1위</b>가 붙어, '
       + '이긴 둘이 다시 붙습니다. 그 승자는 준결승 2경기에서 <b>C조 1위</b>와, '
       + 'A조 1위와 B조 1위는 준결승 1경기에서 맞붙습니다.<br>'
       + 'D조는 1 · 2회전을 건너뛰는 대신 부활전 두 판을 더 이겨야 합니다 — '
       + '그래서 우승까지 이겨야 하는 판이 네 조 모두 다섯 판으로 같습니다.',
  },
};

function renderEvAsl(d) {
  const panel = document.getElementById('evAslPanel');
  if (!panel) return;
  // 대진표 안에 그리는 방식(패자부활전)은 아래 칸을 접는다 —
  // 같은 것을 두 군데 보이면 어느 쪽을 눌러야 하는지 헷갈린다.
  const a = (d && d.finals && !d.finals.inTree) ? d.finals : null;
  panel.hidden = !a;
  if (!a) return;

  const wins = d.groupWins || [];
  const ready = wins.every(Boolean);
  const txt = EV_FINALS_TEXT[a.kind] || EV_FINALS_TEXT.asl;

  const head = document.getElementById('evAslHead');
  if (head) head.textContent = txt.head;
  const how = document.getElementById('evAslHow');
  if (how) how.innerHTML = txt.how;

  const when = document.getElementById('evAslWhen');
  if (when) {
    when.textContent = d.champion ? `우승 · ${d.champion}`
      : !a.canDraw ? (ready ? '진행 중' : '조별 경기가 끝나면 이어집니다')
      : !ready ? '조별 경기가 끝나면 추첨합니다'
      : !a.drawn ? '조별 1위가 다 나왔습니다 — 추첨할 차례'
      : '진행 중';
  }

  const box = document.getElementById('evAslWins');
  if (box) box.innerHTML = evAslWins(d);

  // 추첨 단추는 ASL 에서, 넷이 다 나왔을 때만. 패자부활전은 짝이 못박혀 있어
  // 뽑을 것이 없다(canDraw=false) — 단추를 아예 두지 않는다.
  // 아직 안 뽑았으면 그게 할 일이라 큰 단추로, 다시 뽑는 것은 드물고 되돌릴 수
  // 없는 일이라 작은 단추로 둔다. 둘 다 크게 두었더니 다시 뽑기가 화면에서
  // 가장 큰 빨간 띠가 되어 그것부터 누르게 생겼다.
  const can = a.canDraw && ready && evCanMake();
  const drawBox = document.getElementById('evDrawBox');
  if (drawBox) drawBox.hidden = !(can && !a.drawn);
  const againBox = document.getElementById('evDrawAgainBox');
  if (againBox) againBox.hidden = !(can && a.drawn);

  const stages = document.getElementById('evAslStages');
  if (stages) {
    stages.innerHTML = a.drawn
      ? a.stages.map(st => evAslRow(st, d)).join('')
      : `<div class="log-empty" style="margin:0;">추첨 전입니다 ·
          ${ready ? '위 단추로 조추첨을 하면 대진이 정해집니다.'
                  : '조별 1위가 다 나와야 추첨할 수 있습니다.'}</div>`;
  }
}

async function evDraw() {
  if (evBusy || !evData) return;
  const again = evData.finals && evData.finals.drawn;
  if (again && !confirm('조추첨을 다시 합니다.\n지금까지 치른 본선 결과는 모두 지워집니다.\n계속할까요?')) return;
  evBusy = true;
  try {
    evApply(await apiPost('/api/tournament', { action: 'eventDraw', id: evData.id }));
    showToast('조추첨을 했습니다.');
  } catch (e) { showToast(e.message); }
  evBusy = false;
}

function renderEvBoard() {
  const board = document.getElementById('evBoard');
  const pick = document.getElementById('evPickPanel');
  const logPanel = document.getElementById('evLogPanel');
  if (!board || !pick) return;

  const d = evData;
  board.hidden = !d;
  if (logPanel) logPanel.hidden = !d;
  const aslPanel = document.getElementById('evAslPanel');
  if (aslPanel && !d) aslPanel.hidden = true;

  // 고르는 칸을 보여줄 때는 두 가지다 — 짤 수 있는 사람이고, 아직 대회가
  // 없거나(또는 '다시 고르기'를 연 상태) 일 때.
  //   · 대회가 서 있으면 접는다. 그래야 대진표가 있는데 모르고 새로 짜지 않는다.
  //   · 짤 수 없는 사람에게는 아예 안 보여준다. 누르지도 못하는 명단을
  //     마흔 줄 펼쳐두면 '내가 뭔가 해야 하나' 싶게 만든다.
  const canMake = evCanMake();
  pick.hidden = !canMake || (!!d && !evForcePick);

  const empty = document.getElementById('evEmpty');
  if (empty) empty.hidden = !!d || canMake;

  if (!d) { renderEvPick(); return; }

  const name = document.getElementById('evBoardName');
  if (name) name.textContent = d.title ? `${d.title} · Bracket` : '대진표 · Bracket';
  const when = document.getElementById('evWhen');
  if (when) when.textContent = `${formatDateTime(d.ts)} · ${d.by} 님이 짬 · ${d.entrants.length}명`;

  const champ = document.getElementById('evChamp');
  if (champ) {
    champ.hidden = !d.champion;
    if (d.champion) {
      champ.innerHTML = `<span class="ev-champ-k">WINNER</span>`
        + `<span class="ev-champ-n">${esc(d.champion)}</span>`;
    }
  }

  const how = document.getElementById('evHow');
  if (how) {
    // 되돌리는 법은 **화면에 있는 그대로** 적는다. '되돌리기' 라고만 적어두면
    // 그 글자가 적힌 단추를 찾게 되는데, 화면에 있는 것은 ↺ 하나뿐이다.
    const UNDO = '잘못 눌렀으면 상자 <b>오른쪽 위 <span class="evt-undo-k">↺</span></b> 를 '
      + '누릅니다 — 그 뒤 회전은 저절로 비워집니다.';
    how.innerHTML = !evCanPick()
      ? '결과를 적는 것은 관리자 이상입니다 · 대진표는 누구나 볼 수 있습니다.'
      : (d.finals && d.finals.canDraw)
      ? '조별 경기입니다 · <b>이긴 사람의 이름을 누르면</b> 올라갑니다 · '
        + '조별 1위가 넷 다 나오면 <b>아래 본선</b>에서 조추첨을 합니다.<br>' + UNDO
      : d.finals
      ? '<b>이긴 사람의 이름을 누르면</b> 올라갑니다 · 조 결승이 끝나면 진 사람은 '
        + '<b>패자부활전</b>(맨 아래 칸)으로 내려갑니다.<br>' + UNDO
      : d.champion
      ? '끝났습니다 · ' + UNDO
      : '<b>이긴 사람의 이름을 누르면</b> 다음 회전으로 올라갑니다 · ' + UNDO;
  }

  const box = document.getElementById('evRounds');
  if (box) {
    box.innerHTML = evTreeHtml(d);
    // 나무가 화면보다 넓을 때만 '밀어서 보라'고 적는다. 늘 적어두면
    // 밀 것이 없는 화면에서도 밀어야 하는 줄 안다.
    const wrap = box.querySelector('.evt-wrap');
    const tree = box.querySelector('.evt-tree');
    if (wrap && tree) {
      requestAnimationFrame(() =>
        wrap.classList.toggle('wide', tree.scrollWidth > wrap.clientWidth + 4));
    }
  }

  const btns = document.getElementById('evAdminBtns');
  if (btns) btns.hidden = !evCanMake();
  renderEvFormatSwitch(d);
  renderEvSwap(d);

  renderEvAsl(d);
  renderEvLog();
  renderEvPick();
}

function renderEvLog() {
  const box = document.getElementById('evLog');
  if (!box) return;
  const rows = (evData && evData.log) || [];
  const label = evData ? evLabels(evData) : {};
  const where = (e) => label[e.match] || e.match || '';
  box.innerHTML = rows.map(e => {
    if (e.what === 'make') {
      return `<div class="ev-log-row"><b>대진표를 짰습니다</b> · ${e.n}명
        ${e.groups ? `· ${esc(e.groups.join('/'))} 조` : ''}
        <span class="ev-log-w">${esc(formatDateTime(e.ts))} · ${esc(e.by)}</span></div>`;
    }
    if (e.what === 'draw') {
      return `<div class="ev-log-row"><b>조추첨${e.again ? ' (다시)' : ''}</b>
        · 1경기 ${esc((e.pairs || [])[0] || '')} · 2경기 ${esc((e.pairs || [])[1] || '')}
        <span class="ev-log-w">${esc(formatDateTime(e.ts))} · ${esc(e.by)}</span></div>`;
    }
    if (e.what === 'format' && e.auto) {
      return `<div class="ev-log-row"><b>패자부활전으로 올렸습니다</b>
        · 조 크기가 달라(8/8/8/2) 외대진은 작은 조가 부전승 두 번을 얻습니다
        <span>(조별 경기 결과는 그대로)</span>
        <span class="ev-log-w">${esc(formatDateTime(e.ts))} · 자동</span></div>`;
    }
    if (e.what === 'format') {
      return `<div class="ev-log-row"><b>본선 방식을 바꿨습니다</b>
        · ${esc(EV_FORMAT_NAME[e.from] || e.from || '')} → ${esc(EV_FORMAT_NAME[e.to] || e.to || '')}
        <span>(조별 경기 결과는 그대로)</span>
        <span class="ev-log-w">${esc(formatDateTime(e.ts))} · ${esc(e.by)}</span></div>`;
    }
    if (e.what === 'swap') {
      return `<div class="ev-log-row"><b>선수 교체</b>
        · ${esc(e.out || '')} → ${esc(e['in'] || '')}
        ${e.cleared ? `<span>(${e.cleared}칸 비움)</span>` : ''}
        <span class="ev-log-w">${esc(formatDateTime(e.ts))} · ${esc(e.by)}</span></div>`;
    }
    if (e.what === 'undo') {
      return `<div class="ev-log-row undo">${esc(where(e))} · <b>되돌림</b>
        <span>(${esc(e.was || '')} 승 → 지움)</span>
        <span class="ev-log-w">${esc(formatDateTime(e.ts))} · ${esc(e.by)}</span></div>`;
    }
    return `<div class="ev-log-row">${esc(where(e))} · <b>${esc(e.win)}</b> 승
      ${e.was ? `<span>(${esc(e.was)} 에서 고침)</span>` : ''}
      <span class="ev-log-w">${esc(formatDateTime(e.ts))} · ${esc(e.by)}</span></div>`;
  }).join('');
}

async function loadEvent() {
  try {
    const r = await apiGet('/api/tournament?event=1');
    evData = r.event || null;
  } catch { evData = null; }
  renderEvBoard();
}

/** 서버가 돌려준 대회로 화면을 갈아끼운다 */
function evApply(r) {
  evData = r.event || null;
  evForcePick = false;
  renderEvBoard();
}

async function evMake() {
  if (evBusy) return;
  const entries = evEntries();
  if (entries.length < 2) return;
  if (evData && !confirm('지금 서 있는 대진표를 치우고 새로 짭니다.\n계속할까요?')) return;

  evBusy = true; renderEvPick();
  try {
    const title = (document.getElementById('evTitle') || {}).value || '';
    const groups = evReadGroups();
    const format = (groups && groups.length === 4) ? evReadFormat() : 'tree';
    evApply(await apiPost('/api/tournament',
      { action: 'eventMake', entries, title, groups, format }));
    evGroupsTouched = false;
    const board = document.getElementById('evBoard');
    if (board) board.scrollIntoView({ behavior: 'smooth', block: 'start' });
    showToast(`${entries.length}명으로 대진표를 짰습니다.`);
  } catch (e) {
    showToast(e.message);
  } finally {
    evBusy = false; renderEvPick();
  }
}

async function evPick(match, winner) {
  if (evBusy || !evData) return;
  evBusy = true;
  try {
    evApply(await apiPost('/api/tournament',
      { action: 'eventPick', id: evData.id, match, winner }));
  } catch (e) { showToast(e.message); }
  evBusy = false;
}

async function evUndo(match) {
  if (evBusy || !evData) return;
  if (!confirm('이 경기 결과를 지웁니다.\n뒤 회전에 올라가 있던 자리도 같이 비워집니다.\n계속할까요?')) return;
  evBusy = true;
  try {
    evApply(await apiPost('/api/tournament',
      { action: 'eventUndo', id: evData.id, match }));
    showToast('되돌렸습니다.');
  } catch (e) { showToast(e.message); }
  evBusy = false;
}

/** 고른 본선 방식 */
function evReadFormat() {
  const el = document.querySelector('input[name="evFormat"]:checked');
  const v = el ? el.value : 'tree';
  return EV_FORMAT_NAME[v] ? v : 'tree';
}

/**
 * 서 있는 대진표의 본선 방식 바꾸기 — 리더·웹마스터만.
 *
 * 조별 칸 이름은 세 방식에서 같으므로 **조별 경기 결과를 잃지 않는다.**
 * 대진표를 다시 짜면 선 차례를 새로 섞으니 이미 치른 경기가 날아가는데,
 * 방식만 바꾸는 길이 있으면 대회 중에도 갈아탈 수 있다.
 */
function renderEvFormatSwitch(d) {
  const wrap = document.getElementById('evFormatSwitch');
  if (!wrap) return;
  const four = d && (d.groups || []).length === 4;
  wrap.hidden = !(d && evCanMake());
  if (wrap.hidden) return;

  const now = document.getElementById('evFormatNow');
  if (now) now.textContent = EV_FORMAT_NAME[d.format] || d.format || '';

  const btns = document.getElementById('evFormatBtns');
  if (!btns) return;
  // 외대진으로는 늘 갈 수 있다. 나머지는 4조일 때만.
  const can = ['tree', 'rep', 'asl'].filter(f => f !== d.format && (f === 'tree' || four));
  btns.innerHTML = can.length
    ? can.map(f => `<button type="button" class="btn-mini" data-evfmt="${f}"
        >${esc(EV_FORMAT_TO[f])} 바꾸기</button>`).join('')
    : '<span class="foot-note" style="margin:0;">4조가 아니라 외대진만 됩니다.</span>';
}

async function evSetFormat(format) {
  if (evBusy || !evData) return;
  const name = EV_FORMAT_NAME[format] || format;
  if (!confirm(`본선 방식을 ${EV_FORMAT_TO[format] || name} 바꿉니다.\n`
    + '조별 경기 결과는 그대로 남습니다.\n이미 치른 본선 결과만 지워집니다.\n\n계속할까요?')) return;
  evBusy = true;
  try {
    evApply(await apiPost('/api/tournament',
      { action: 'eventFormat', id: evData.id, format }));
    showToast(`${name} 방식으로 바꿨습니다.`);
  } catch (e) { showToast(e.message); }
  evBusy = false;
}

/**
 * 선수 교체 — 관리자 이상(결과를 적는 사람과 같은 자리).
 *
 * 부상·불참으로 한 명이 빠질 때 쓴다. 참가자를 다시 고르면 선 차례를 새로 섞어
 * **이미 치른 경기가 날아간다** — 한 명 때문에 그럴 일은 아니다.
 *
 * 고른 것은 `evSwapSel` 에 들고 있는다. 이 탭도 자동 갱신으로 다시 그려지는데,
 * 그때 목록을 새로 채우면 고르던 이름이 첫 줄로 되돌아간다.
 */
const evSwapSel = { out: '', in: '' };

function renderEvSwap(d) {
  const box = document.getElementById('evSwapBox');
  if (!box) return;
  box.hidden = !(d && evCanPick() && (d.entrants || []).length);
  if (box.hidden) return;

  const inEv = new Set(d.entrants);
  const fill = (el, list, keep) => {
    if (!el) return;
    // 고르던 이름이 아직 목록에 있으면 그대로 둔다.
    const want = list.includes(keep) ? keep : (list[0] || '');
    const same = el.options.length === list.length
      && list.every((h, i) => el.options[i].value === h);
    if (!same) {
      el.innerHTML = list.map(h => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
    }
    el.value = want;
    return want;
  };
  const outs = [...d.entrants].sort((x, y) => x.localeCompare(y));
  const ins = rlRanked().map(p => p.handle).filter(h => !inEv.has(h))
    .sort((x, y) => x.localeCompare(y));
  evSwapSel.out = fill(document.getElementById('evSwapOut'), outs, evSwapSel.out) || '';
  evSwapSel.in = fill(document.getElementById('evSwapIn'), ins, evSwapSel.in) || '';

  const go = document.getElementById('evSwapGo');
  if (go) go.disabled = !(evSwapSel.out && evSwapSel.in);
}

async function evSwap() {
  if (evBusy || !evData) return;
  const out = evSwapSel.out, inn = evSwapSel.in;
  if (!out || !inn) return;
  // 빠지는 사람이 이긴 경기가 있으면 그 칸이 빈다는 것을 먼저 알린다.
  const won = Object.values(evData.picks || {}).filter(v => v === out).length;
  if (!confirm(`${out} 자리에 ${inn} 을(를) 넣습니다.\n`
    + '조 나누기와 적어둔 다른 결과는 그대로 남습니다.\n'
    + (won ? `${out} 이(가) 이긴 경기 ${won}칸은 비웁니다 — 치르지 않은 경기입니다.\n` : '')
    + '\n계속할까요?')) return;
  evBusy = true;
  try {
    const r = await apiPost('/api/tournament',
      { action: 'eventSwap', id: evData.id, out, in: inn });
    evApply(r);
    evSwapSel.out = '';
    showToast(`${inn} 으로 바꿨습니다.`
      + (r && r.cleared ? ` 결과 ${r.cleared}칸을 비웠습니다.` : ''));
  } catch (e) { showToast(e.message); }
  evBusy = false;
}

async function evClose() {
  if (!evData) return;
  if (!confirm('이 대회를 치웁니다.\n대진표가 화면에서 사라집니다(기록은 남습니다).\n계속할까요?')) return;
  try {
    evApply(await apiPost('/api/tournament', { action: 'eventClose', id: evData.id }));
    showToast('치웠습니다.');
  } catch (e) { showToast(e.message); }
}

function initEventEvents() {
  evPicked = new Set(rlReadJson(EV_PICK_KEY));

  const list = document.getElementById('evList');
  if (list) list.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || el.type !== 'checkbox') return;
    if (el.checked) evPicked.add(el.value); else evPicked.delete(el.value);
    evSavePicked();
    renderEvPick();
  });

  const search = document.getElementById('evSearch');
  if (search) search.addEventListener('input', renderEvList);

  const all = document.getElementById('evAll');
  if (all) all.addEventListener('click', () => {
    // 검색어로 걸러진 명단이 아니라 **회원 전체**다. 검색해 둔 채로
    // 눌렀을 때 보이는 사람만 들어가면 몇 명이 들어갔는지 알 수 없다.
    evPicked = new Set(rlRanked().map(p => p.handle));
    evSavePicked();
    renderEvPick();
  });

  const none = document.getElementById('evNone');
  if (none) none.addEventListener('click', () => {
    evPicked.clear(); evSavePicked(); renderEvPick();
  });

  const groups = document.getElementById('evGroups');
  if (groups) groups.addEventListener('input', () => { evGroupsTouched = true; renderEvPick(); });

  const auto = document.getElementById('evAuto');
  if (auto) auto.addEventListener('click', () => { evGroupsTouched = false; renderEvPick(); });

  const make = document.getElementById('evMake');
  if (make) make.addEventListener('click', evMake);

  const rounds = document.getElementById('evRounds');
  if (rounds) rounds.addEventListener('click', (e) => {
    const un = e.target.closest('[data-evundo]');
    if (un) return evUndo(un.dataset.evm);
    const win = e.target.closest('[data-evwin]');
    if (win && !win.disabled) evPick(win.dataset.evm, win.dataset.evwin);
  });

  const close = document.getElementById('evClose');
  if (close) close.addEventListener('click', evClose);

  const swOut = document.getElementById('evSwapOut');
  if (swOut) swOut.addEventListener('change', () => { evSwapSel.out = swOut.value; });
  const swIn = document.getElementById('evSwapIn');
  if (swIn) swIn.addEventListener('change', () => { evSwapSel.in = swIn.value; });
  const swGo = document.getElementById('evSwapGo');
  if (swGo) swGo.addEventListener('click', evSwap);

  const remake = document.getElementById('evRemake');
  if (remake) remake.addEventListener('click', () => {
    evForcePick = true;
    renderEvBoard();
    const p = document.getElementById('evPickPanel');
    if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const fsw = document.getElementById('evFormatBtns');
  if (fsw) fsw.addEventListener('click', (e) => {
    const b = e.target.closest('[data-evfmt]');
    if (b) evSetFormat(b.dataset.evfmt);
  });

  const fbox = document.getElementById('evFormatBox');
  if (fbox) fbox.addEventListener('change', () => { evFormatTouched = true; renderEvPick(); });

  for (const id of ['evDraw', 'evDrawAgain']) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', evDraw);
  }

  // 본선 칸도 같은 방식으로 받는다 — 이름을 누르면 이긴 것, ↺·✕ 는 되돌리기
  const asl = document.getElementById('evAslStages');
  if (asl) asl.addEventListener('click', (e) => {
    const un = e.target.closest('[data-evundo]');
    if (un) return evUndo(un.dataset.evm);
    const win = e.target.closest('[data-evwin]');
    if (win && !win.disabled) evPick(win.dataset.evm, win.dataset.evwin);
  });

  const refresh = document.getElementById('evRefresh');
  if (refresh) refresh.addEventListener('click', loadEvent);
}

/* ---------- 초기화 ---------- */

/** 탭만 켠다 — 받아오는 일 없이 화면만 바꾼다. */
function showTabOnly(name) {
  const panel = document.getElementById('tab-' + name);
  if (!panel) return false;
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  panel.classList.add('active');
  return true;
}

function activateTab(name) {
  const panel = document.getElementById('tab-' + name);
  if (!panel) return;
  // 탭 줄 밖에 있는 버튼(우측 상단 관리자)도 같이 표시를 맞춘다
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  panel.classList.add('active');

  if (name === 'standing') {
    // 브라우저가 검색창을 자동으로 채워두면 목록이 비어 보인다.
    // STANDING 으로 올 때는 항상 전체 목록부터 보여준다.
    const search = document.getElementById('searchInput');
    if (search && search.value) { search.value = ''; }
    renderStanding();
  }
  // 그 탭이 쓰는 것만 받아온다. 리폿 하나 보자고 출석·대회·게시판까지
  // 새로 받으면 왕복이 일곱 번 이어져 탭이 늦게 열린다.
  if (name === 'history') loadState().then(() => { renderHistory(); renderStanding(); renderTop5(); });
  if (name === 'attendance') {
    loadAttendance().then(renderAttendance);
    loadVoteStats().then(renderVoteStats);
  }
  // 자료실은 다른 사람이 방금 올렸을 수 있으니 들어갈 때 새로 받아온다
  if (name === 'files') { showFileView('list'); loadFiles().then(renderFiles); }
  // 사진첩도 마찬가지다. 지난번에 보던 사진이나 올리던 화면이 그대로 남아
  // 있으면 다시 들어왔을 때 어리둥절하므로, 언제나 목록부터 보여준다.
  if (name === 'photos') { showPhotoList(); loadPosts().then(renderPhotos); }
  if (name === 'launcher') { loadRooms().then(renderLauncher); }
  // 명단은 순위표에서 이미 받아둔 것을 쓴다. 비었을 때만 한 번 더 받아온다.
  if (name === 'roulette') {
    (players.length ? Promise.resolve() : loadState()).then(renderRoulette);
    loadRlLog(1);
  }
  // 사다리도 같은 명단을 쓴다
  if (name === 'ladder') {
    (players.length ? Promise.resolve() : loadState()).then(renderLadder);
    loadLdLog(1);
  }
  // 이벤트도 같은 명단을 쓴다. 대진표는 들어올 때마다 새로 받아온다 —
  // 다른 사람이 방금 결과를 적었을 수 있다.
  if (name === 'event') {
    (players.length ? Promise.resolve() : loadState()).then(renderEvPick);
    loadEvent();
  }
}

/**
 * 주소로 탭을 연다 — `/#attendance`, 그리고 `/#novote`.
 *
 * 카카오톡 **공식** 오픈채팅봇은 미리 저장해둔 글만 보낸다. 정해둔 시각에
 * 정해둔 문구를 뿌릴 뿐이라 매일 바뀌는 미투표 명단을 글에 넣을 수 없다.
 * 대신 **바뀌지 않는 링크 한 줄**을 공지에 넣어두면, 누르는 그 순간의 명단이
 * 나온다. 봇은 글만 보내고 명단은 사이트가 그린다.
 *
 * `#novote` 는 출석 탭을 열고 미투표자 칸까지 내려준다 — 휴대폰에서 공지를
 * 누른 사람이 시간대 칸을 지나 한참 긁어내리지 않아도 되게.
 * 로그인은 필요 없다(출석 화면은 로그아웃 상태에서도 보인다).
 */
const TAB_ALIAS = { novote: 'attendance' };

function tabFromHash() {
  const key = (location.hash || '').replace(/^#/, '').trim();
  if (!key) return false;
  const name = TAB_ALIAS[key] || key;
  if (!document.getElementById('tab-' + name)) return false;
  activateTab(name);
  if (key === 'novote') scrollToNovote();
  return true;
}

/**
 * 미투표자 칸은 받아온 뒤에야 그려지므로 잠깐 기다렸다가 내린다.
 *
 * **한 번 내리고 끝내면 안 된다** — 아래쪽 '투표 현황 · 월별'이 늦게 들어오며
 * 높이를 바꿔, 맞춰둔 자리가 화면 한가운데로 밀린다. 그래서 잠시 뒤 한 번 더
 * 맞춘다. 그 사이 사람이 손으로 긁었으면 그만둔다 — 보던 자리를 뺏지 않는다.
 */
function scrollToNovote(tries = 0) {
  const el = document.querySelector('.slot-col.novote');
  if (!el) { if (tries < 40) setTimeout(() => scrollToNovote(tries + 1), 150); return; }
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  let touched = false;
  const mark = () => { touched = true; };
  addEventListener('wheel', mark, { once: true, passive: true });
  addEventListener('touchstart', mark, { once: true, passive: true });
  // **그때 다시 찾아야 한다.** renderAttendance 가 칸을 통째로 다시 그리므로
  // 여기서 들고 있던 노드는 떨어져 나간 것이 되고, 떨어진 노드에 대고
  // scrollIntoView 를 불러봐야 아무 일도 안 일어난다(실측: 475px 에서 안 움직임).
  const again = (left) => {
    if (touched) return;
    const now = document.querySelector('.slot-col.novote');
    if (!now) return;
    if (Math.abs(now.getBoundingClientRect().top) > 24) {
      now.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (left > 0) setTimeout(() => again(left - 1), 700);
  };
  setTimeout(() => {
    removeEventListener('wheel', mark);
    removeEventListener('touchstart', mark);
    again(2);
  }, 900);
}

function initTabs() {
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  // 주소에 적혀 들어온 탭. 없으면 HTML 에 켜둔 순위 그대로 둔다.
  tabFromHash();
  window.addEventListener('hashchange', tabFromHash);

  const home = document.getElementById('homeLink');
  if (home) home.addEventListener('click', () => {
    activateTab('standing');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

/**
 * 화면 밝기(화이트/다크) 전환.
 * 기본값은 화이트이고, 사용자가 고른 값만 브라우저에 남겨 다음 방문에도 유지한다.
 * 첫 페인트 전에 적용하는 코드는 index.html <head> 안에 따로 들어있다.
 */
function initTheme() {
  const btn = document.getElementById('themeToggle');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('r6-theme', next); } catch { /* 사생활 보호 모드 등 */ }
  });
}

function initStandingEvents() {
  document.getElementById('searchInput').addEventListener('input', renderStanding);
  document.querySelectorAll('#standingTable th').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      if (key === 'rank') return;
      if (sortKey === key) sortDir *= -1; else { sortKey = key; sortDir = -1; }
      renderStanding();
    });
  });
}

function initAdminEvents() {
  const lockedBtn = document.getElementById('adminLockedLoginBtn');
  if (lockedBtn) lockedBtn.addEventListener('click', showLoginModal);
  const reportBtn = document.getElementById('reportLoginBtn');
  if (reportBtn) reportBtn.addEventListener('click', showLoginModal);
  const postBtn = document.getElementById('postLoginBtn');
  if (postBtn) postBtn.addEventListener('click', showLoginModal);
  document.getElementById('historyRefreshBtn').addEventListener('click', async () => {
    await refreshAll();
    showToast('최신 기록을 불러왔습니다.');
  });
  document.getElementById('exportBtn').addEventListener('click', exportData);
  document.getElementById('importBtn').addEventListener('click', () => document.getElementById('importFile').click());
  document.getElementById('importFile').addEventListener('change', handleImportFile);

  for (const which of ['win', 'lose']) {
    const btn = document.getElementById(which + 'Clear');
    if (btn) btn.addEventListener('click', () => clearSide(which));
  }

  document.getElementById('resetPick').addEventListener('click', () => {
    const nWin = getChecked('winList').length;
    const nLose = getChecked('loseList').length;
    const total = nWin + nLose;
    if (!total) return;
    if (total >= 2 && !confirm(`체크한 ${total}명을 모두 지우고 처음부터 다시 고를까요?`)) return;
    clearPicks();
    showToast('체크를 모두 지웠습니다');
  });

  document.getElementById('submitMatch').addEventListener('click', async () => {
    const winners = getChecked('winList');
    const losers = getChecked('loseList');
    if (winners.length < MIN_SIDE || losers.length < MIN_SIDE) return;
    await recordTeamMatch(winners, losers);
  });

  document.getElementById('resetBtn').addEventListener('click', async () => {
    if (!confirm('모든 선수의 승/패/포인트를 0으로 초기화하고 경기 기록을 삭제합니다. 계속하시겠습니까?')) return;
    try {
      await apiPost('/api/data', { action: 'reset', keepPlayers: true });
      await refreshAll();
      showToast('전체 기록이 초기화되었습니다.');
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('modalOverlay').addEventListener('click', e => {
    if (e.target.id === 'modalOverlay' && !e.currentTarget.classList.contains('force')) closeModal();
  });
}

/**
 * 화면에 필요한 것을 모두 받아온다.
 *
 * 하나씩 기다리면 일곱 번의 왕복이 줄줄이 이어져, 왕복 한 번이 200ms 인
 * 회선에서는 그것만으로 1초가 넘는다. 서로 기댈 것이 없는 요청들이므로
 * 한꺼번에 보낸다. 하나가 실패해도 나머지는 그려야 하니 결과는 따지지 않는다.
 */
async function refreshAll() {
  await Promise.allSettled([
    loadState(), loadSeasons(), loadAttendance(),
    loadTournament(), loadPosts(), loadRooms(), loadAccounts(),
  ]);
  renderAll();
}

/**
 * 지난번에 적어둔 표로 조용히 다시 들어간다.
 * 표가 만료됐거나 서버에서 지워졌으면 버리고 로그아웃 상태로 시작한다.
 */
async function restoreLogin() {
  const token = readKey(TOKEN_KEY);
  if (!token) return;
  authToken = token;
  try {
    const d = await apiPost('/api/account', { action: 'me' });
    if (d && d.account) { me = d.account; return; }
  } catch { /* 만료됐거나 못 쓰는 표 */ }
  authToken = null;
  me = null;
  clearLogin();
}

function showFatal(msg) {
  const el = document.getElementById('connBanner');
  if (el) { el.textContent = msg; el.style.display = 'block'; }
}

/**
 * 방만 띄운 창의 채비.
 *
 * 화면은 방 하나로 좁히고, 순위·출석 같은 나머지는 받아오지도 않는다.
 * 창을 닫으면 방에서도 나간다 — 목록에 유령이 남지 않도록.
 */
async function bootRoomWindow() {
  document.documentElement.classList.add('room-only');
  roomWindowTitle();
  initUnreadWatch();
  rememberRoomWinSize();
  markRoomWindow();
  // 탭만 켠다. activateTab 은 켜면서 목록을 또 받아오는데, 바로 아래에서
  // 들어가기 응답으로 같은 것을 받으므로 왕복이 한 번 헛돈다.
  showTabOnly('launcher');
  if (!authToken) { showRoomFail('로그인이 풀렸습니다 · 창을 닫고 다시 들어와주세요.'); return; }

  let d = null;
  try {
    // 창을 열면서 이미 보내둔 것이 있으면 그것을 쓴다
    d = await (entering || apiPost('/api/room', { action: 'enter', room: roomParam }));
  } catch (e) {
    // 표가 만료됐으면 들고 있어봐야 계속 튕긴다
    if (e.status === 401) { authToken = null; me = null; clearLogin(); }
    // 이 창에는 방 목록이 없다. 못 들어간 이유를 여기서 말해주지 않으면
    // 빈 화면만 남아 무슨 일이 났는지 알 수가 없다.
    showRoomFail(e.message);
    return;
  }
  // 들어가기 응답이 계정도 실어 온다. 누구인지 따로 물어볼 일이 없다.
  if (d.account) me = d.account;
  else await restoreLogin();   // 아직 옛 서버라면
  renderAuthBar();
  applyRooms(d);
  hideRoomLoad();
  renderLauncher();
  roomWindowTitle();
}

/**
 * 방 창이 뜨자마자 보내두는 들어가기 요청.
 *
 * 표는 브라우저에 이미 적혀 있으므로 내가 누구인지 확인되기를 기다릴 필요가
 * 없다. 확인과 들어가기를 함께 보내 왕복 한 번을 아낀다.
 */
let entering = null;

async function boot() {
  // 방 창이면 무엇보다 먼저 들어가기를 띄운다. 화면을 꾸미는 동안 서버가
  // 나란히 일하도록 — 이 요청이 방 창에서 가장 오래 걸리는 일이다.
  if (isRoomWindow) {
    authToken = window.__enterToken || readKey(TOKEN_KEY);
    // 문서 첫머리에서 이미 띄워둔 것이 있으면 그것을 쓴다. 없을 때만 여기서 던진다.
    if (window.__enter) entering = window.__enter;
    else if (authToken) {
      entering = apiPost('/api/room', { action: 'enter', room: roomParam });
      // 여기서 한 번 받아두지 않으면 await 전에 실패했을 때 "처리되지 않은
      // 거부"로 잡힌다. 실제 처리는 bootRoomWindow 가 한다.
      entering.catch(() => {});
    }
  }

  initTheme();
  initTabs();
  initStandingEvents();
  initAdminEvents();
  initHistoryEvents();
  initAccountEvents();
  initTournamentEvents();
  initBoardEvents();
  initScheduleEvents();
  initLauncherEvents();
  initRoomJump();
  initCapEvents();
  initWhoEvents();
  initPlayingWatch();
  initSeatMenu();
  initMonthPickers();
  initHistoryPager();
  initFileEvents();
  initPhotoEvents();
  initAdminPagers();
  initDefSlots();
  initVoteStats();
  initWhoCard();
  initRouletteEvents();
  initLadderEvents();
  initEventEvents();
  initAwakeEvents();
  renderAuthBar();
  try {
    if (isRoomWindow) {
      // 방 창이 할 일은 방에 들어가는 것 하나뿐이다. 누구인지 확인하는
      // 왕복은 들어가기 응답이 대신해준다 — 서버를 한 번만 두드린다.
      if (entering) await bootRoomWindow();
      else { showRoomFail('로그인이 풀렸습니다 · 창을 닫고 다시 들어와주세요.'); return; }
      window.addEventListener('pagehide', () => {
        clearRoomWindow();
        sendLeaveBeacon();
      });
      return;
    }
    // 표를 먼저 확인해야 첫 화면부터 로그인한 사람으로 그려진다
    await restoreLogin();
    renderAuthBar();
    await refreshAll();
    // 초기 비밀번호를 그대로 쓰거나 이메일이 없으면 여기서도 창이 떠야 한다
    if (me) runRequiredSetup();
  } catch (e) {
    showFatal('⚠ 서버에 연결하지 못했습니다. (' + e.message + ') — 이 페이지는 서버(API)와 함께 배포해야 동작합니다.');
  }
  // 자동 갱신 — 순위 탭을 '보고 있는 동안'만. 뒤에 켜둔 탭이나 자리를 뜬
  // 화면은 부르지 않는다. 돌아오면 visibilitychange 가 곧바로 한 번 받아온다.
  setInterval(async () => {
    if (!document.getElementById('tab-standing').classList.contains('active')) return;
    if (!pageVisible() || idleAway()) return;
    try { await loadState(); renderStanding(); renderTop5(); } catch { /* noop */ }
  }, STANDING_POLL_MS);
}

boot();
