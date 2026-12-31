import { randomInt } from 'node:crypto';
import {
  q, tx, body, methodGuard, requireUser, currentStaff, requireStaff, requireAdmin,
  currentAdmin, currentUser, audit,
  ensureLadder, rowToLadder,
  winGain, lossGain, cleanReason, ensureMatchVoid, noScoreFor,
  ensureHostDraws, rowToDraw, TEAM_NAMES, replay, nightStart,
} from './_lib.js';
import { ensureSeason, ensureRescore, syncSeason } from './_season.js';

/**
 * GET  /api/match?host=1&page=N        호스트 뽑기 기록 (누구나 볼 수 있다)
 * POST /api/match                      경기 기록 (로그인한 회원 누구나)
 * POST /api/match {action:'void'}      기록 취소  (로그인)
 * POST /api/match {action:'restore'}   취소 되돌리기 (로그인)
 * POST /api/match {action:'host'}      팀 나누기 + 팀별 호스트 뽑기
 * POST /api/match {action:'hostResult'} 그 판의 승패 등록
 * POST /api/match {action:'hostManual'}  그 판은 리폿에서 손으로 썼다고 표시
 * POST /api/match {action:'hostVoid'}   그 판 하나만 무효 (로그인)
 * POST /api/match {action:'hostClear'}  뽑기 기록 비우기 (로그인)
 *
 * 호스트 뽑기가 여기 얹혀 있는 까닭: Vercel Hobby 는 서버리스 함수가 12개까지다.
 * 지금 11개라 새 파일을 만들 수 없다. 경기와 한 몸인 기능이라 여기에 둔다.
 */
export default async function handler(req, res) {
  if (!methodGuard(req, res, ['GET', 'POST'])) return;
  if (req.method === 'GET') return hostLog(req, res);
  const b = body(req);
  if (b.action === 'void') return voidMatch(req, res, b);
  if (b.action === 'restore') return restoreMatch(req, res, b);
  if (b.action === 'host') return hostDraw(req, res, b);
  if (b.action === 'hostResult') return hostResult(req, res, b);
  if (b.action === 'hostManual') return hostManual(req, res, b);
  if (b.action === 'hostVoid') return hostVoid(req, res, b);
  if (b.action === 'hostClear') return hostClear(req, res, b);
  if (b.action === 'ladder') return ladderDraw(req, res, b);
  if (b.action === 'ladderLog') return ladderLog(req, res, b);
  if (b.action === 'rules') return rulesSave(req, res, b);
  if (b.action === 'ladderVoid') return ladderVoid(req, res, b);
  return record(req, res, b);
}

/* ---------- 기록 ---------- */

/** 한 팀의 최소 인원. 1:1 은 래더 경기로 치지 않는다. */
const MIN_SIDE = 2;

async function record(req, res, b) {
  const me = await requireUser(req, res);
  if (!me) return;

  const { winners = [], losers = [] } = b;
  if (!Array.isArray(winners) || !Array.isArray(losers)) {
    return res.status(400).json({ error: '승리 팀과 패배 팀을 선택해주세요.' });
  }
  // 1:1 은 경기로 치지 않는다. 2:2 부터 기록한다.
  if (winners.length < MIN_SIDE || losers.length < MIN_SIDE) {
    return res.status(400).json({
      error: `${MIN_SIDE}:${MIN_SIDE} 경기부터 기록할 수 있습니다 · 각 팀에 ${MIN_SIDE}명 이상 골라주세요.`,
    });
  }
  const dup = winners.filter(w => losers.includes(w));
  if (dup.length) {
    return res.status(400).json({ error: '같은 선수를 양쪽에 동시에 넣을 수 없습니다: ' + dup.join(', ') });
  }
  // 늦은 참석자 칸은 없앴다. 새로 들어오는 기록에는 담지 않는다 —
  // 새로고침하지 않은 화면이 아직 보내올 수 있어 조용히 흘린다.

  try {
    // 늦은 참석자 칸이 아직 없는 데이터베이스일 수 있다
    await ensureMatchVoid();
    // 점수 규칙이 바뀐 채로 배포됐으면 먼저 그 달을 다시 센다.
    // 트랜잭션 **바깥**이라야 한다 — 안에서 부르면 같은 잠금을 두고 서로 기다린다.
    await ensureRescore();
    const result = await tx((c) => recordCore(c, me, winners, losers));

    await audit(me, 'record_match', { winners, losers });
    res.status(200).json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/**
 * 점수를 매기고 경기 한 줄을 남긴다. 트랜잭션 안에서 부른다.
 *
 * 리폿 화면과 호스트 뽑기 화면이 같은 길을 쓴다 — 어느 쪽으로 넣든
 * 점수가 달라지면 안 되기 때문이다.
 */
async function recordCore(c, me, winners, losers) {
  // 달이 바뀐 뒤 첫 기록이면 여기서 시즌을 넘긴다. 새 경기는 새 시즌에 들어간다.
  const season = await ensureSeason(c);
  const all = [...winners, ...losers];
  const { rows } = await c.query(
    `SELECT * FROM players WHERE handle = ANY($1) FOR UPDATE`, [all]
  );
  const found = new Set(rows.map(r => r.handle));
  const missing = all.filter(h => !found.has(h));
  if (missing.length) throw new Error('명단에 없는 선수입니다: ' + missing.join(', '));

  const now = new Date();
  const ts = now.getTime();

  // 11월부터는 그날 0시~18시에 출석 체크를 한 사람만 점수를 받는다.
  // 경기는 그대로 기록된다 — 빠지는 것은 점수뿐이다.
  const noScore = await noScoreFor(c, all, ts);
  const skipped = new Set(noScore);
  const winnerResults = [];

  for (const h of winners) {
    const p = rows.find(r => r.handle === h);
    const streak = p.last_result === 'W' ? p.streak + 1 : 1;
    const gained = skipped.has(h) ? 0 : winGain(streak, ts);
    await c.query(
      `UPDATE players SET point = point + $1, wins = wins + 1, streak = $2,
              last_result = 'W', last_match = $3 WHERE handle = $4`,
      [gained, streak, now, h]
    );
    winnerResults.push({ handle: h, gained });
  }

  for (const h of losers) {
    const p = rows.find(r => r.handle === h);
    const streak = p.last_result === 'L' ? p.streak - 1 : -1;
    await c.query(
      `UPDATE players SET point = point + $1, losses = losses + 1, streak = $2,
              last_result = 'L', last_match = $3 WHERE handle = $4`,
      [skipped.has(h) ? 0 : lossGain(ts), streak, now, h]
    );
  }

  const ins = await c.query(
    `INSERT INTO matches (winners, losers, late, noscore, ts, recorded_by, season)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [JSON.stringify(winnerResults), JSON.stringify(losers), JSON.stringify([]),
     JSON.stringify(noScore), ts, me, season.current ? season.current.id : null]
  );

  return { winnerResults, noScore, ts, matchId: Number(ins.rows[0].id), season };
}

/* ---------- 취소 · 되돌리기 ---------- */

async function voidMatch(req, res, b) {
  const me = await requireStaff(req, res);
  if (!me) return;

  let reason;
  try { reason = cleanReason(b.reason); }
  catch (e) { return res.status(400).json({ error: e.message }); }

  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '어떤 기록인지 알 수 없습니다.' });
  }

  try {
    const at = Date.now();
    const m = await apply(id, async (c, row) => {
      if (row.voided_at != null) throw new Error('이미 취소된 기록입니다.');
      await c.query(
        `UPDATE matches SET voided_at = $1, voided_by = $2, void_reason = $3 WHERE id = $4`,
        [at, me, reason, id]
      );
    });
    await audit(me, 'void_match', {
      id, reason, ts: m.ts, winners: winnerHandles(m), losers: m.losers || [],
      late: m.late || [], recordedBy: m.recorded_by,
    });
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

async function restoreMatch(req, res, b) {
  const me = await requireStaff(req, res);
  if (!me) return;

  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '어떤 기록인지 알 수 없습니다.' });
  }

  try {
    const m = await apply(id, async (c, row) => {
      if (row.voided_at == null) throw new Error('취소된 기록이 아닙니다.');
      await c.query(
        `UPDATE matches SET voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = $1`,
        [id]
      );
    });
    await audit(me, 'restore_match', {
      id, ts: m.ts, winners: winnerHandles(m), losers: m.losers || [],
      late: m.late || [],
    });
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/**
 * 기록 하나를 손보고 성적을 다시 계산한다.
 *
 * ensureSeason 이 거는 잠금 덕분에 새 경기 기록과 겹치지 않는다.
 * 두 사람이 동시에 취소를 눌러도 순서대로 한 번씩만 처리된다.
 */
async function apply(id, change) {
  await ensureMatchVoid();
  return tx(async (c) => {
    const season = await ensureSeason(c);
    const seasonId = season.current ? season.current.id : null;

    const { rows } = await c.query(`SELECT * FROM matches WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows.length) throw new Error('없는 기록입니다.');
    const row = rows[0];

    // 마감된 달의 순위는 그대로 얼려둔다. 지난 기록을 건드리면 그때의
    // 최종 순위표와 어긋나므로, 진행 중인 달의 기록만 손댈 수 있다.
    if ((row.season || null) !== seasonId) {
      throw new Error('이미 마감된 달의 기록은 취소할 수 없습니다.');
    }

    await change(c, row);
    await replay(c, seasonId);
    return row;
  });
}

function winnerHandles(row) {
  const w = Array.isArray(row.winners) ? row.winners : [];
  return w.map(x => (typeof x === 'string' ? x : x.handle));
}

/* ---------- 호스트 뽑기 ---------- */

/**
 * 모인 사람 수. 팀 수로 나누는 것이 아니라 머릿수로 받는다.
 *
 * 스물둘·스물여섯처럼 네 팀으로 딱 떨어지지 않는 수가 있어서다. 그때는
 * 경기 안에서만 인원을 맞춘다 — 22명이면 1경기 6:6, 2경기 5:5.
 * 한 경기 안의 두 팀은 언제나 같은 인원이다.
 */
const HOST_TOTAL_MIN = { 2: 4, 4: 8 };
const HOST_TOTAL_MAX = 26;

/**
 * 팀마다 몇 명씩 들어갈지. 앞에서부터 둘씩 한 경기가 된다.
 *   2팀 16명 → [8, 8]
 *   4팀 24명 → [6, 6, 6, 6]
 *   4팀 22명 → [6, 6, 5, 5]   (1경기 6:6 · 2경기 5:5)
 */
function groupSizes(total, teams) {
  if (teams === 2) return [total / 2, total / 2];
  const half = total / 2;              // 경기마다 한 팀씩 몫을 나눠 갖는다
  const big = Math.ceil(half / 2);
  return [big, big, half - big, half - big];
}
/** 한 쪽에 보여줄 기록 수 */
const LOG_PER = 10;

/** 고른 난수로 자리를 섞는다 (Fisher–Yates) */
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 팀을 나누는 방식.
 *
 *   'fresh'    — 무작위로 섞되 **계속 같은 편이던 짝을 떼어 놓는다**. 승률은 안 본다.
 *   'random'   — 완전 무작위. 아무것도 보지 않는다.
 *   'balanced' — 두 팀의 누적 승률 평균이 비슷해지도록 나누고, 그중 최근에 덜
 *                묶인 조합에서 무작위로 뽑는다(`splitTeams`). 포인트는 안 본다.
 *
 * 2026-12-31 에 'balanced' → 'random'(v207) → 'fresh'(v208) 로 바꿨다.
 * **되돌리려면 이 값만 바꾸면 된다.** 룰렛 화면의 안내문(`r6_ladder.html`)도
 * 같이 고쳐야 한다. 지금 안 불리는 쪽 코드도 지우지 말 것.
 */
const SPLIT_MODE = 'fresh';

/** 연속 기록을 찾으러 돌아볼 판 수. 며칠 쉰 사람의 지난 판도 잡히게 넉넉히 둔다. */
const STREAK_WINDOW = 30;
/** 연속 한 번마다 벌점이 몇 배가 되는지. 3연속 하나가 1연속 여럿보다 무거워야 한다. */
const STREAK_BASE = 3;
/** 벌점이 가장 적은 조합에서 이만큼(나온 폭의 비율)까지는 같이 제비를 뽑는다. */
const FRESH_SLACK = 0.05;

/**
 * 짝마다 **지금 몇 판째 연속으로 같은 편인지**. 둘이 같이 나온 판만 센다.
 * 갈라진 판을 만나면 거기서 끊긴다.
 */
async function recentStreaks(c) {
  const { rows } = await c.query(
    `SELECT teams, team_a, team_b FROM host_draws ORDER BY ts DESC LIMIT $1`, [STREAK_WINDOW]
  );
  // teams 가 생기기 전 기록은 team_a·team_b 에만 있다
  return streaksOf(rows.map(r => ((r.teams && r.teams.length)
    ? r.teams.map(t => t.order || [])
    : [r.team_a || [], r.team_b || []])));
}

/** draws 는 최근 판이 앞이다. 한 판은 팀(아이디 배열)의 배열. */
function streaksOf(draws) {
  const run = new Map(), done = new Set();
  for (const parts of draws) {
    const at = parts.flatMap((part, i) => part.map(h => [h, i]));
    for (let x = 0; x < at.length; x++) {
      for (let y = x + 1; y < at.length; y++) {
        const k = pairKey(at[x][0], at[y][0]);
        if (done.has(k)) continue;
        if (at[x][1] === at[y][1]) run.set(k, (run.get(k) || 0) + 1);
        else done.add(k);
      }
    }
  }
  return run;
}

/**
 * 무작위로 여러 번 섞어 보고, 계속 같은 편이던 짝이 가장 적게 든 것들 중에서
 * 제비를 뽑는다. 승률은 보지 않는다.
 *
 * **같은 편이 아예 안 되게 할 수는 없다.** 여덟 명을 4:4 로 나누면 직전 판의
 * 같은 편 가운데 적어도 셋 중 하나는 또 만난다. 그래서 '한 번 더'가 아니라
 * **'계속'** 을 막는다 — 연속이 길수록 벌점이 세 배씩 커진다.
 *
 * 11~12월 실제 명단 254판을 차례로 돌려 잰 값(1000짝당):
 *                       3연속   4연속   최장
 *   완전 무작위          46.7    20.7   11판
 *   최근 10판 횟수(예전)  39.2    11.8   10판
 *   연속 벌점(지금)       19.0     1.3    6판
 */
function splitFresh(rows, sizes, run) {
  const tries = [];
  for (let t = 0; t < SPLIT_TRIES; t++) {
    const parts = splitRandom(rows, sizes);
    let cost = 0;
    for (const part of parts) {
      for (let x = 0; x < part.length; x++) {
        for (let y = x + 1; y < part.length; y++) {
          const n = run.get(pairKey(part[x], part[y])) || 0;
          if (n) cost += STREAK_BASE ** Math.min(n, 6) - 1;
        }
      }
    }
    tries.push({ parts, cost });
  }
  const low = Math.min(...tries.map(t => t.cost));
  const span = Math.max(...tries.map(t => t.cost)) - low;
  const ok = tries.filter(t => t.cost <= low + span * FRESH_SLACK);
  return ok[randomInt(ok.length)].parts;
}

/**
 * 완전 무작위로 나눈다. 모든 조합이 같은 확률로 나온다.
 * 경기마다 인원이 다를 수 있으므로(6:6 · 5:5) 경기 순서만 짝째로 섞는다.
 */
function splitRandom(rows, sizes) {
  const games = [];
  for (let i = 0; i < sizes.length; i += 2) games.push([sizes[i], sizes[i + 1]]);
  const mix = shuffle(rows.map(p => p.handle));
  let at = 0;
  return shuffle(games).flat().map(n => mix.slice(at, at += n));
}

/**
 * 몇 가지 조합을 만들어 보고 고를지. 여덟 명이면 서로 다른 조합이 35가지뿐이라
 * 이 정도면 거의 다 나온다.
 */
const SPLIT_TRIES = 300;
/**
 * '고르게 나뉘었다'고 쳐줄 허용폭 — **한 사람당 승률 몇 %p** 로 잡는다.
 *
 * 가장 고른 조합 하나만 쓰면 안 된다. 점수든 승률이든 숫자가 벌어진 명단에서는
 * 답이 거의 하나로 정해져, 같은 사람들로 돌리면 **늘 같은 팀**이 나온다.
 * 그래서 '충분히 고른' 것들을 모아 그중에서 제비를 뽑는다(아래 '신선도'와 함께).
 *
 * 폭을 사람 수에 비례시키는 까닭은 합을 견주기 때문이다. 6명 팀의 합은
 * 6명분이므로 같은 '1인당 2%p' 라도 합으로는 0.12 가 된다.
 *
 * 11명(9~10월 20판 이상)으로 6:6 을 4000번 짜고 **11월 실제 성적으로**
 * 채점해 고른 값이다. 추정에 쓴 달과 채점에 쓴 달을 갈라 놓아야 공정하다 —
 * 같은 데이터로 재면 좁을수록 좋다는 답만 나온다.
 *
 *   1인당    두 팀 실력 차(평균)   고를 수 있는 조합
 *    1%p           3.9%p                49가지
 *    2%p           4.0%p                96가지   ← 여기
 *    3%p           4.2%p               139가지
 *    5%p           4.5%p               208가지
 *
 * 1%p 는 더 고르지만 고를 조합이 절반으로 줄어 짝이 굳는다. 2%p 는 차이가
 * 0.1%p 밖에 안 늘면서 조합은 두 배다. 참고로 아무 기준 없이 섞으면 5.7%p,
 * 예전 POINT 방식도 5.7%p 였다(아래 careerRates 설명 참고).
 */
const SPLIT_SLACK = 0.02;   // 한 사람당 2%p
/**
 * '충분히 고른' 조합들 가운데, 가장 신선한 것보다 이만큼까지는 같이 친다.
 *
 * 0 에 가까우면 늘 가장 신선한 하나만 남아 조합이 **고리처럼 돌기** 시작한다
 * (0.1 로 두었더니 점수가 비슷한 명단에서 조합이 7가지로 줄어, 짝은 고루
 * 섞이는데 같은 진용이 일곱 판마다 돌아왔다). 1 이면 신선도를 안 보는 것과 같다.
 *
 * 같은 명단 300판 기준:
 *   0.1 → 조합  7가지, 짝 43%로 완전히 고름
 *   0.2 → 조합 34가지, 짝 41~44%     ← 여기
 *   0.5 → 조합 34가지, 짝 39~46%
 */
const REPEAT_SLACK = 0.2;

/**
 * 이 밤에 호스트로 뽑힌 횟수. 아이디(소문자)마다 몇 번인지 센다.
 * '이 밤'은 18시에 시작해 다음 날 18시에 끝난다(`nightStart` · _lib.js).
 *
 * 하룻밤에 두 번 맡는 일이 없게 하려고 본다. 사람이 적어 어쩔 수 없는 날에는
 * 두 번째도 맡아야 하므로 '못 한다'가 아니라 '뒤로 민다'로 쓴다.
 * 1순위만 센다 — 1순위가 못 잡아 2순위가 맡은 날까지는 알 길이 없다.
 */
async function hostCountToday(c) {
  const { rows } = await c.query(
    `SELECT teams, host_a, host_b FROM host_draws WHERE ts >= $1`, [nightStart()]
  );
  const n = new Map();
  const add = (h) => {
    if (!h) return;
    const k = String(h).toLowerCase();
    n.set(k, (n.get(k) || 0) + 1);
  };
  for (const r of rows) {
    // teams 가 생기기 전 기록은 host_a·host_b 에만 있다
    if (r.teams && r.teams.length) for (const t of r.teams) add((t.order || [])[0]);
    else { add(r.host_a); add(r.host_b); }
  }
  return n;
}

/**
 * 최근 몇 판을 돌아볼지. 열 판이면 하룻밤 치가 넉넉히 들어온다.
 */
const PAIR_WINDOW = 10;

/**
 * 최근에 같은 편이었던 짝을 센다. `a|b`(소문자, 가나다순) → 무게.
 *
 * 가까운 판일수록 무겁게 센다(가장 최근 판이 10, 열 판 전이 1). 어제 같은 편이었던
 * 것보다 **바로 앞 판에 같은 편이었던 것**이 훨씬 거슬리기 때문이다.
 */
/* ---------- 누적 승률 ----------
 *
 * 팀을 맞추는 잣대다. 예전에는 **이번 달 POINT 합**으로 맞췄는데, 재어 보니
 * 그게 공평하게 만드는 일을 거의 하지 못했다.
 *
 *   POINT 와 판수의 상관 +0.95   ← POINT 는 사실상 '얼마나 자주 나왔나'
 *   POINT 와 승률의 상관 +0.62
 *
 * 많이 나온 사람이 많은 점수를 갖는다. 그래서 POINT 합을 맞추면 **출석을**
 * 맞추는 셈이 되고, 실력은 그대로 기울어 있다. 9~10월 기록으로 팀을 짜고
 * 11월 실제 성적으로 채점해 보니 POINT 방식(5.7%p)이 **아무 기준 없이 섞은
 * 것(5.7%p)과 같았다.** 승률로 맞추면 4.0%p 로 줄었다.
 *
 * 그래서 **시즌을 가리지 않고 쌓인 전적**을 쓴다. 이번 달 것만 쓰면 매달
 * 1일에 모두 0승 0패가 되어 한동안 아무 잣대가 없다.
 */
/* 보정 세기. 전적을 '가상의 K판 5할' 과 섞어 본다 —  (w + K/2) / (n + K).
 *
 *   1판 1승  → 52%      10판 10승 → 67%      40판 28승(70%) → 65%
 *   3판 3승  → 57%      20판 20승 → 75%
 *
 * **'몇 판 이상만 센다' 는 선을 긋지 않는 까닭.** 그렇게도 재어 봤는데
 * (10판 미만은 무조건 5할) 보정만 한 것과 오차가 똑같았다. 보정이 이미 적은
 * 판수를 5할 쪽으로 당겨 놓기 때문이다. 선을 그으면 9판은 통째로 버리고
 * 10판은 다 믿는 절벽이 생기는데, 얻는 것이 없다.
 *
 * K 는 20 으로 올렸다. 실제 실력 분포(24~70%, 표준편차 11%p)로 2만 번씩
 * 돌려 고른 값이다:
 *
 *            추정 오차(5판)   실제 45% 이하인 사람을 60% 이상으로 볼 확률
 *   보정없음    17.8%p              27.5%      ← 1판 1승이 100% 가 되는 쪽
 *   K=10         8.2%p               8.3%
 *   K=20         7.7%p               0.9%      ← 여기
 *   K=30         7.6%p               0.0%
 *
 * K=30 이 더 안전하지만 오래 뛴 사람까지 5할 쪽으로 당겨 실력 차를 뭉갠다.
 * 20 이면 오차는 더 낮으면서 잘못 볼 위험이 10 의 1/9 이다.
 */
const RATE_PRIOR = 20;

async function careerRates(c, handles) {
  const { rows } = await c.query(
    `SELECT h, count(*) FILTER (WHERE won) AS w, count(*) AS n FROM (
         SELECT COALESCE(e->>'handle', e#>>'{}') AS h, true AS won
           FROM matches m, jsonb_array_elements(m.winners) e
          WHERE m.voided_at IS NULL
         UNION ALL
         SELECT COALESCE(e->>'handle', e#>>'{}'), false
           FROM matches m, jsonb_array_elements(m.losers) e
          WHERE m.voided_at IS NULL
       ) t
      WHERE h = ANY($1)
      GROUP BY h`, [handles]
  );
  const rate = new Map();
  for (const r of rows) {
    const w = Number(r.w), n = Number(r.n);
    // 판수가 적으면 5할 쪽으로 당겨 둔다. 2판 2승이 100% 로 서면 그 사람
    // 하나 때문에 팀이 통째로 기운다.
    rate.set(r.h, (w + RATE_PRIOR / 2) / (n + RATE_PRIOR));
  }
  return rate;
}

async function recentTeammates(c) {
  const { rows } = await c.query(
    `SELECT teams, team_a, team_b FROM host_draws ORDER BY ts DESC LIMIT $1`, [PAIR_WINDOW]
  );
  const seen = new Map();
  rows.forEach((r, i) => {
    const weight = PAIR_WINDOW - i;
    // teams 가 생기기 전 기록은 team_a·team_b 에만 있다
    const parts = (r.teams && r.teams.length)
      ? r.teams.map(t => t.order || [])
      : [r.team_a || [], r.team_b || []];
    for (const part of parts) {
      for (let x = 0; x < part.length; x++) {
        for (let y = x + 1; y < part.length; y++) {
          const k = pairKey(part[x], part[y]);
          seen.set(k, (seen.get(k) || 0) + weight);
        }
      }
    }
  });
  return seen;
}

/** 짝 이름표. 순서를 타지 않게 가나다순으로 세운다. */
function pairKey(a, b) {
  const x = String(a).toLowerCase(), y = String(b).toLowerCase();
  return x < y ? x + '|' + y : y + '|' + x;
}

/**
 * 팀 안의 차례를 정한다. 이 차례가 곧 호스트 순번이다.
 *
 * 먼저 섞은 뒤 이 밤에 호스트를 맡은 횟수가 적은 사람부터 앞에 세운다.
 * 같은 횟수끼리는 섞인 차례 그대로다(정렬이 안정적이라 그렇다) — 그래서
 * 아직 안 맡은 사람들 사이에서는 여전히 제비뽑기다.
 *
 * `skip` 에 든 사람은 **맡은 횟수보다 먼저** 따져 맨 뒤로 민다. 횟수로만
 * 밀면 그 밤에 아무도 안 맡은 첫 판에서 맨 앞에 설 수 있다 — 하필 그때가
 * 가장 흔한 경우다.
 */
function hostOrder(handles, today, skip = new Set()) {
  const n = (h) => today.get(String(h).toLowerCase()) || 0;
  const back = (h) => (skip.has(String(h).toLowerCase()) ? 1 : 0);
  return shuffle([...handles]).sort((a, b) => back(a) - back(b) || n(a) - n(b));
}

/* ---------- 룰렛 세부 규칙 (같은 팀 금지 · 호스트 제외) ----------
 *
 * 어떤 둘은 같은 편에 서면 판이 한쪽으로 기운다. 또 어떤 사람은 회선이 약해
 * 호스트를 잡으면 판이 깨진다. 둘 다 사람이 적어줘야 아는 일이다.
 *
 * **이름은 저장소에 두지 않는다.** '이 둘은 갈라놓는다' 는 당사자가 보면 기분
 * 상할 일이고 이 저장소는 공개다. 화면에도 뽑기 결과에도 아무 표시가 없다 —
 * 리더·웹마스터가 세부 설정을 열었을 때만 보인다.
 *
 * 처음에는 Vercel 환경변수로만 받았다. 그런데 **환경변수는 저장만 하고
 * Redeploy 를 안 하면 돌고 있는 배포에 안 들어간다.** 그걸 모르고 두 번
 * 헛돌았다(2026-11-21~22, 둘이 같은 팀에 호스트까지 걸렸다). 그래서 DB 에
 * 두고 사이트에서 바로 고치게 바꿨다(v184) — 누르면 그 순간부터 먹는다.
 *
 * 환경변수도 계속 읽는다. 둘 다 있으면 합친다.
 */
const APART_MAX = 20;
const HOST_SKIP_MAX = 30;
const SPREAD_MAX = 30;
const RULES_KEY = 'roulette_rules';

async function ensureMeta(c) {
  const run = c ? (q2, p2) => c.query(q2, p2) : (q2, p2) => q(q2, p2);
  await run(`CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
}

/**
 * DB 에 적어둔 세부 규칙. {apart:[[a,b]...], skip:[아이디...], spread:[아이디...]}
 *
 * `apart` 와 `spread` 는 **다른 것이다.**
 *   apart  — 이 둘은 **반드시** 갈라놓는다. 못 지키는 조합은 아예 버린다.
 *   spread — 이 사람들이 **가급적** 한 팀에 몰리지 않게 한다. 고르게 퍼진 쪽을
 *            고를 뿐, 못 지킨다고 버리지 않는다.
 *
 * 셋이 넘는 사람을 apart 로 묶으면 안 된다 — 7명을 두 팀에 나누면 비둘기집
 * 원리로 한 팀에 넷이 몰리므로 모든 짝을 지키는 조합이 **아예 없고**, 그러면
 * `splitTeams` 가 조용히 전부 포기해 **먼저 걸어둔 짝까지 같이 풀린다.**
 * 실측(대상 7명·일반 7명·50판): 21쌍을 넣었더니 한 쌍만 걸었을 때 0/50 이던
 * 것이 22/50 으로 되돌아갔다. 여럿을 흩는 일은 `spread` 가 맡는다.
 */
async function loadRules(c) {
  await ensureMeta(c);
  const rows = c
    ? (await c.query(`SELECT value FROM app_meta WHERE key = $1`, [RULES_KEY])).rows
    : await q(`SELECT value FROM app_meta WHERE key = $1`, [RULES_KEY]);
  let apart = [], skip = [], spread = [];
  if (rows.length) {
    try {
      const v = JSON.parse(rows[0].value) || {};
      if (Array.isArray(v.apart)) apart = v.apart;
      if (Array.isArray(v.skip)) skip = v.skip;
      if (Array.isArray(v.spread)) spread = v.spread;
    } catch { /* 깨져 있으면 없는 셈 친다 */ }
  }
  // 환경변수도 함께 — 예전 방식으로 넣어둔 것이 있으면 살려준다
  for (const chunk of String(process.env.SPLIT_APART || '').split(',')) {
    const [a, b] = chunk.split(':').map(x => String(x || '').trim());
    if (a && b && a !== b) apart.push([a, b]);
  }
  for (const x of String(process.env.HOST_SKIP || '').split(',')) {
    const h = String(x || '').trim();
    if (h) skip.push(h);
  }
  for (const x of String(process.env.TEAM_SPREAD || '').split(',')) {
    const h = String(x || '').trim();
    if (h) spread.push(h);
  }
  // 맞춰볼 때는 소문자로, 화면에 보일 때는 적은 그대로.
  const names = [...new Set(skip.map(h => String(h || '').trim()).filter(Boolean))]
    .slice(0, HOST_SKIP_MAX);
  const spreadNames = [...new Set(spread.map(h => String(h || '').trim()).filter(Boolean))]
    .slice(0, SPREAD_MAX);
  return {
    apart: cleanApart(apart),
    skip: new Set(names.map(h => h.toLowerCase())),
    skipNames: names,
    spread: new Set(spreadNames),
    spreadNames,
  };
}

function cleanApart(list) {
  const out = []; const seen = new Set();
  for (const p of list) {
    if (!Array.isArray(p) || p.length !== 2) continue;
    const a = String(p[0] || '').trim(), b = String(p[1] || '').trim();
    if (!a || !b || a === b) continue;
    const k = [a.toLowerCase(), b.toLowerCase()].sort().join('|');
    if (seen.has(k)) continue;
    seen.add(k); out.push([a, b]);
    if (out.length >= APART_MAX) break;
  }
  return out;
}

/**
 * 팀을 나눈다 — 누적 승률로 균형을 맞추되, 매번 같은 짝이 되지 않게.
 *
 * 처음에는 차이가 가장 적은 조합을 끝까지 찾아 들어갔다. 그랬더니 점수가
 * 저마다 다른 날에는 답이 하나로 정해져, 같은 사람들로 돌리면 **늘 같은 팀**이
 * 나왔다(실제 순위 여덟 명으로 200번 돌려 조합이 한 가지였다).
 *
 * 그래서 가장 고른 하나를 찾지 않는다. 여러 조합을 만들어 본 뒤
 * '충분히 고른' 것들을 모아 그중에서 제비를 뽑는다. 몇 점 차이는 어차피
 * 경기에서 느껴지지 않고, 매번 다른 사람과 한 편이 되는 쪽이 낫다.
 *
 * 그런데 제비뽑기만으로는 모자랐다. 창 안에 든 조합이 스무 가지라도 어떤 짝은
 * 그중 열몇 가지에 들어 있다 — 점수가 그렇게 생겨 먹어서다. 그러면 아무리
 * 고르게 뽑아도 그 둘은 두 판에 한 판보다 자주 한 편이 되고, 당하는 사람
 * 눈에는 "맨날 쟤랑 같은 편"으로 보인다.
 *
 * 그래서 최근 열 판의 짝을 보고, **요즘 자주 같은 편이던 짝이 적게 든 조합**
 * 쪽으로 제비를 몰아준다(`seen`). 여전히 제비뽑기지만, 방금 한 편이었던
 * 사람과 또 묶이는 조합은 뒤로 빠진다.
 */
function splitTeams(rows, sizes, seen = new Map(), apart = [], rate = new Map(), spread = new Set()) {
  // 기록이 없는 사람은 5할로 둔다 — 모른다는 뜻이지 못한다는 뜻이 아니다.
  const of = (p) => (rate.has(p.handle) ? rate.get(p.handle) : 0.5);
  // 허용폭은 **한 사람당 몇 %p** 로 잡는다. 팀이 커지면 합의 폭도 그만큼 커야
  // 같은 뜻이 된다. 좁히면 더 고르게 나뉘지만 고를 조합이 줄어 늘 같은 팀이
  // 나온다 — 재어 보고 고른 값이다(1인 2%p: 두 팀 차 4.0%p, 고를 조합 96개).
  const slack = SPLIT_SLACK * (sizes[0] || 1);

  const tries = [];
  for (let t = 0; t < SPLIT_TRIES; t++) {
    const mix = shuffle([...rows]);
    const parts = [];
    let at = 0;
    for (const n of sizes) { parts.push(mix.slice(at, at + n)); at += n; }

    // 맞붙는 두 팀끼리만 견준다. 6명 팀과 5명 팀의 합을 맞대는 것은 뜻이 없고,
    // 어차피 한 경기 안의 두 팀은 인원이 같다.
    const sum = (part) => part.reduce((n, p) => n + of(p), 0);
    let gap = 0;
    for (let i = 0; i < parts.length; i += 2) {
      gap = Math.max(gap, Math.abs(sum(parts[i]) - sum(parts[i + 1])));
    }

    // 이 조합이 품고 있는 '요즘 자주 보던 짝'의 무게. 낮을수록 새 얼굴이다.
    let repeat = 0;
    for (const part of parts) {
      for (let x = 0; x < part.length; x++) {
        for (let y = x + 1; y < part.length; y++) {
          repeat += seen.get(pairKey(part[x].handle, part[y].handle)) || 0;
        }
      }
    }
    // 흩어야 할 사람들이 **같은 팀에서 만난 짝의 수**. 한 팀에 k 명이 몰리면
    // k*(k-1)/2 쌍이 생기므로, 이 값이 가장 작을 때가 가장 고르게 퍼진 것이다.
    // 팀이 둘이든 넷이든, 팀 인원이 달라도 그대로 쓸 수 있다.
    let clump = 0;
    if (spread.size) {
      for (const part of parts) {
        const k = part.reduce((n, p) => n + (spread.has(p.handle) ? 1 : 0), 0);
        clump += (k * (k - 1)) / 2;
      }
    }
    tries.push({ parts, spread: gap, repeat, clump });
  }

  /* 같은 팀 금지 짝은 **먼저** 걸러낸다.
   *
   * 점수·신선도보다 앞에 두는 까닭은, 이것이 '되도록' 이 아니라 '반드시' 이기
   * 때문이다. 뒤에 두면 점수가 잘 맞는다는 이유로 둘이 한 팀이 될 수 있다.
   * 300번 섞는 동안 조건에 맞는 것이 하나도 안 나오는 일은 두 팀만 되어도
   * 거의 없지만(한 짝이 갈라질 확률이 절반쯤이다), 짝을 여럿 걸어 서로
   * 부딪히면 생길 수 있다. 그때는 조용히 그냥 나눈다 — 룰렛이 멈추거나
   * 화면에 '누구와 누구를 못 갈라놨다' 고 적히는 것보다는 낫다.
   */
  let kept = tries;
  if (apart.length) {
    const same = (parts, x, y) => parts.some(
      part => part.some(p => p.handle === x) && part.some(p => p.handle === y));
    const fit = tries.filter(t => apart.every(([x, y]) => !same(t.parts, x, y)));
    if (fit.length) kept = fit;   // 하나도 없으면 못 지킨 채로 간다
  }

  const best = Math.min(...kept.map(t => t.spread));
  let fair = kept.filter(t => t.spread <= best + slack);

  /* 흩어야 할 사람들 — **실력 균형 안에서** 가장 고르게 퍼진 것만 남긴다.
   *
   * apart 와 달리 버리지 않고 **고를 뿐이다.** 7명을 두 팀에 나누면 한 팀에
   * 넷이 몰리는 것을 피할 수 없으므로(비둘기집), '반드시' 로 두면 지킬 수 있는
   * 조합이 하나도 없어 규칙 전체가 무효가 된다. 그래서 '가장 덜 몰린 쪽'을
   * 고르는 방식으로 둔다 — 완벽히 못 갈라도 할 수 있는 만큼은 한다.
   *
   * 실력 균형보다 **뒤에** 두는 까닭은, 앞에 두면 고르게 퍼뜨리느라 한쪽 팀이
   * 세지기 때문이다. 경기가 재미없어지는 쪽이 더 큰 손해다.
   */
  if (spread.size) {
    const low = Math.min(...fair.map(t => t.clump));
    fair = fair.filter(t => t.clump <= low);
  }

  // 고른 것들 중에서 다시 신선한 쪽만 남긴다. 한계를 절대값이 아니라 이번에
  // 나온 폭(span)의 비율로 잡는 까닭은, 무게가 사람 수·판 수에 따라 몇 배씩
  // 달라지기 때문이다. 기록이 없어 다 똑같으면(span 0) 전부 남아 그냥 제비뽑기다.
  const reps = fair.map(t => t.repeat);
  const low = Math.min(...reps);
  const span = Math.max(...reps) - low;
  const limit = low + Math.max(1, Math.round(span * REPEAT_SLACK));
  const fresh = fair.filter(t => t.repeat <= limit);
  const pick = fresh[randomInt(fresh.length)];

  // 이름표도 섞어 붙인다. A 가 늘 센 팀이면 이름이 뜻을 가져버린다.
  // 다만 짝은 흐트러뜨리지 않는다 — 6명 팀이 5명 팀과 붙으면 안 된다.
  const pairs = [];
  for (let i = 0; i < pick.parts.length; i += 2) {
    pairs.push(shuffle([pick.parts[i], pick.parts[i + 1]]));
  }
  return shuffle(pairs).flat().map(part => part.map(p => p.handle));
}

/**
 * POST {action:'host', entries, teams}
 *
 * 팀을 나누고 팀마다 호스트 순번을 매긴다. 대진과 선호스트도 여기서 정한다.
 * teams 가 2 면 A·B 한 경기, 4 면 A·B / C·D 두 경기를 동시에 한다.
 * 인원은 entries 의 머릿수로 받는다 — 22명처럼 네 팀으로 딱 떨어지지 않아도
 * 경기 안에서만 맞추면 되기 때문이다(1경기 6:6 · 2경기 5:5).
 *
 * 팀도 순번도 서버가 고른다. 화면에서 짜 올리게 두면 돌리는 사람이 원하는
 * 대로 만들 수 있고, 그러면 기록을 남기는 뜻이 없어진다.
 */
async function hostDraw(req, res, b) {
  const me = await requireUser(req, res);
  if (!me) return;

  const teams = b.teams == null ? 2 : Number(b.teams);
  if (teams !== 2 && teams !== 4) {
    return res.status(400).json({ error: '두 팀 또는 네 팀으로만 나눌 수 있습니다.' });
  }
  const entries = Array.isArray(b.entries) ? b.entries.map(String) : null;
  if (!entries) return res.status(400).json({ error: '참가자 목록이 올바르지 않습니다.' });
  if (new Set(entries).size !== entries.length) {
    return res.status(400).json({ error: '같은 사람이 두 번 들어 있습니다.' });
  }

  const total = entries.length;
  const min = HOST_TOTAL_MIN[teams];
  if (total < min || total > HOST_TOTAL_MAX) {
    return res.status(400).json({
      error: `${teams}팀으로 나눌 때는 ${min}명부터 ${HOST_TOTAL_MAX}명까지 고를 수 있습니다 · 지금 ${total}명입니다.`,
    });
  }
  // 한 경기 안의 두 팀은 인원이 같아야 하므로 짝수여야 한다
  if (total % 2) {
    return res.status(400).json({ error: `짝수로 골라주세요 · 지금 ${total}명입니다.` });
  }
  const sizes = groupSizes(total, teams);
  if (sizes.some(n => n < 2)) {
    return res.status(400).json({ error: '한 팀에 두 명은 있어야 합니다.' });
  }
  // 표에 남기는 대표 인원. 경기마다 다를 수 있어 가장 큰 쪽을 적는다.
  const size = sizes[0];

  try {
    await ensureHostDraws();
    const out = await tx(async (c) => {
      const season = await ensureSeason(c);
      // 포인트는 지금 명단에서 읽는다 — 화면이 보낸 값을 믿지 않는다
      const { rows } = await c.query(
        `SELECT handle, point FROM players WHERE handle = ANY($1)`, [entries]
      );
      const found = new Set(rows.map(r => r.handle));
      const missing = entries.filter(h => !found.has(h));
      if (missing.length) throw new Error('명단에 없는 선수입니다: ' + missing.join(', '));

      // 팀 안의 차례가 곧 호스트 순번이다 — 1순위가 호스트를 못 잡으면 2순위,
      // 그래도 안 되면 3순위가 맡는다. 이 밤에 이미 맡은 사람은 뒤로 민다.
      const rules = await loadRules(c);
      let parts;
      if (SPLIT_MODE === 'balanced') {
        // 최근에 같은 편이었던 짝은 덜 묶이게 한다
        const seen = await recentTeammates(c);
        const rate = await careerRates(c, entries);
        parts = splitTeams(rows, sizes, seen, rules.apart, rate, rules.spread);
      } else if (SPLIT_MODE === 'fresh') {
        parts = splitFresh(rows, sizes, await recentStreaks(c));
      } else {
        parts = splitRandom(rows, sizes);
      }
      const names = TEAM_NAMES.slice(0, teams);
      const today = await hostCountToday(c);
      const teamRows = parts.map((handles, i) => ({
        name: names[i], order: hostOrder(handles, today, rules.skip),
      }));

      // 앞에서부터 둘씩 붙여 대진을 만든다. 이름표를 이미 섞었으므로 어느 팀이
      // 어느 팀과 붙을지도 여기서 갈린다.
      const pairs = [];
      for (let i = 0; i < teams; i += 2) {
        pairs.push({
          a: names[i], b: names[i + 1],
          first: randomInt(2) ? names[i] : names[i + 1],
          result: null, matchId: null, by: null, at: null,
        });
      }

      const ts = Date.now();
      const ins = await c.query(
        `INSERT INTO host_draws
           (ts, size, team_a, team_b, host_a, host_b, first_team, drawn_by, season, teams, pairs)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [ts, size,
         // 옛 칸은 비워둘 수 없다. 앞의 두 팀을 그대로 적어 둔다.
         JSON.stringify(teamRows[0].order), JSON.stringify(teamRows[1].order),
         teamRows[0].order[0], teamRows[1].order[0], pairs[0].first,
         me, season.current ? season.current.id : null,
         JSON.stringify(teamRows), JSON.stringify(pairs)]
      );
      return rowToDraw(ins.rows[0]);
    });

    await audit(me, 'host_draw', { id: out.id, size, teams, total, sizes, pairs: out.pairs,
      order: out.teams.map(t => `${t.name}:${t.order.join('>')}`) });
    res.status(200).json({ ok: true, draw: out });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/**
 * POST {action:'hostResult', id, pair, winner}
 *
 * 나눠준 팀 그대로 승패를 매긴다. 점수 계산은 리폿과 같은 길을 쓴다.
 * 네 팀이면 경기가 둘이므로 pair 로 어느 경기인지 가린다.
 */
async function hostResult(req, res, b) {
  const me = await requireUser(req, res);
  if (!me) return;

  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '어떤 판인지 알 수 없습니다.' });
  }
  const winner = String(b.winner || '').toUpperCase();
  const at = b.pair == null ? 0 : Number(b.pair);

  try {
    await ensureHostDraws();
    await ensureMatchVoid();
    await ensureRescore();
    const out = await tx(async (c) => {
      const { rows } = await c.query(`SELECT * FROM host_draws WHERE id = $1 FOR UPDATE`, [id]);
      if (!rows.length) throw new Error('없는 판입니다.');
      const d = rowToDraw(rows[0]);

      const pair = d.pairs[at];
      if (!pair) throw new Error('없는 경기입니다.');
      if (pair.result) throw new Error('이미 결과를 올린 경기입니다.');
      // 리폿에서 손으로 쓴 판이다. 여기서 또 올리면 점수가 두 번 들어간다.
      if (pair.manual) {
        throw new Error('수기작성으로 표시된 경기입니다. 표시를 지운 뒤 올려주세요.');
      }
      if (winner !== pair.a && winner !== pair.b) {
        throw new Error('이긴 팀을 골라주세요.');
      }

      const order = (name) => (d.teams.find(t => t.name === name) || { order: [] }).order;
      const winners = order(winner);
      const losers = order(winner === pair.a ? pair.b : pair.a);
      const r = await recordCore(c, me, winners, losers);

      const next = d.pairs.map((p, i) => i !== at ? p
        : { ...p, result: winner, matchId: r.matchId, by: me, at: r.ts });
      await c.query(`UPDATE host_draws SET pairs = $1 WHERE id = $2`, [JSON.stringify(next), id]);
      // 두 팀짜리는 옛 칸도 맞춰 둔다 — 그 칸만 보는 자리가 아직 있을 수 있다
      if (d.teams.length === 2) {
        await c.query(
          `UPDATE host_draws SET result = $1, match_id = $2, result_by = $3, result_ts = $4
            WHERE id = $5`,
          [winner, r.matchId, me, r.ts, id]
        );
      }
      return { ...r, winners, losers, pairs: next };
    });

    await audit(me, 'host_result', { id, pair: at, winner, winners: out.winners, losers: out.losers });
    res.status(200).json({ ok: true, winnerResults: out.winnerResults, noScore: out.noScore || [],
      ts: out.ts, pairs: out.pairs });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/** 수기작성 사유 최대 길이 */
const MAX_MANUAL = 100;

/**
 * POST {action:'hostManual', id, pair, reason}            수기작성으로 표시
 * POST {action:'hostManual', id, pair, clear:true}        그 표시를 지움
 *
 * 중간에 사람이 바뀌면 나눠준 팀과 실제로 뛴 팀이 달라서, 리폿 탭에서 손으로
 * 쓴다. 그런데 뽑기 기록에는 '결과 미등록' 으로 남아 있으니 아무도 안 쓴 줄
 * 알고 여기서 또 올려 **점수가 두 번 들어가는 일**이 잦았다. 그래서 '여기선
 * 올리지 마라' 는 표시를 남긴다.
 *
 * **점수는 건드리지 않는다.** 경기도 만들지 않는다. 표시일 뿐이다.
 * 잘못 눌렀으면 적은 사람이나 웹마스터가 지울 수 있다 — 점수가 걸려 있지 않으니
 * 되돌리는 데 웹마스터를 기다릴 까닭이 없다.
 */
async function hostManual(req, res, b) {
  const me = await requireUser(req, res);
  if (!me) return;

  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '어떤 판인지 알 수 없습니다.' });
  }
  const at = b.pair == null ? 0 : Number(b.pair);
  const clear = b.clear === true;

  let reason = '';
  if (!clear) {
    reason = String(b.reason == null ? '' : b.reason).trim().replace(/\s+/g, ' ');
    if (!reason) return res.status(400).json({ error: '수기작성 사유를 적어주세요.' });
    if (reason.length > MAX_MANUAL) {
      return res.status(400).json({ error: `사유는 ${MAX_MANUAL}자까지 쓸 수 있습니다.` });
    }
  }

  try {
    await ensureHostDraws();
    const admin = await currentStaff(req);
    const out = await tx(async (c) => {
      const { rows } = await c.query(`SELECT * FROM host_draws WHERE id = $1 FOR UPDATE`, [id]);
      if (!rows.length) throw new Error('없는 판입니다.');
      const d = rowToDraw(rows[0]);

      const pair = d.pairs[at];
      if (!pair) throw new Error('없는 경기입니다.');
      if (pair.result) throw new Error('이미 결과를 올린 경기입니다.');

      if (clear) {
        if (!pair.manual) throw new Error('수기작성으로 표시된 경기가 아닙니다.');
        if (pair.manual.by !== me && !admin) {
          throw new Error('적은 사람이나 웹마스터만 지울 수 있습니다.');
        }
      } else if (pair.manual) {
        throw new Error('이미 수기작성으로 표시된 경기입니다.');
      }

      const mark = clear ? null : { reason, by: me, at: Date.now() };
      const next = d.pairs.map((p, i) => {
        if (i !== at) return p;
        const { manual, ...rest } = p;
        return mark ? { ...rest, manual: mark } : rest;
      });
      await c.query(`UPDATE host_draws SET pairs = $1 WHERE id = $2`, [JSON.stringify(next), id]);
      return { pairs: next, manual: mark };
    });

    await audit(me, clear ? 'host_manual_clear' : 'host_manual', { id, pair: at, reason });
    res.status(200).json({ ok: true, pairs: out.pairs, manual: out.manual });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/** GET ?host=1&page=N — 진행 기록. 로그인하지 않아도 볼 수 있다. */
async function hostLog(req, res) {
  const want = req.query && (req.query.host || req.query.draws);
  if (!want) return res.status(400).json({ error: '무엇을 찾는지 알 수 없습니다.' });

  try {
    await ensureHostDraws();
    const page = Math.max(1, Number((req.query && req.query.page) || 1) || 1);
    const [cnt, rows] = await Promise.all([
      q(`SELECT count(*)::int AS n FROM host_draws`),
      q(`SELECT * FROM host_draws ORDER BY ts DESC, id DESC LIMIT $1 OFFSET $2`,
        [LOG_PER, (page - 1) * LOG_PER]),
    ]);
    const total = cnt[0].n;

    /* 숨은 규칙이 **실제로 읽혔는지** 확인할 창구.
     *
     * SPLIT_APART·HOST_SKIP 은 화면에 아무 표시를 안 남기도록 만들었는데,
     * 그 탓에 "넣었는데 왜 안 되지" 를 확인할 길이 없었다. Vercel 환경변수는
     * 저장만 하고 Redeploy 를 안 하면 돌고 있는 배포에는 안 들어간다 —
     * 실제로 그 일이 있었다(2026-11-21, 둘이 같은 팀에 호스트까지 걸렸다).
     *
     * **개수만** 보낸다. 이름은 여전히 어디에도 안 나간다. 리더·웹마스터만 본다.
     */
    // 리더·웹마스터에게는 세부 규칙을 그대로 돌려준다 — 거기서 고칠 수 있게.
    const boss = await currentAdmin(req);
    const rules = boss ? await loadRules(null) : null;
    const cfg = rules
      ? { apart: rules.apart, skip: rules.skipNames, spread: rules.spreadNames }
      : null;

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      page, per: LOG_PER, total,
      pages: Math.max(1, Math.ceil(total / LOG_PER)),
      draws: rows.map(rowToDraw),
      ...(cfg ? { cfg } : {}),
    });
  } catch (e) {
    res.status(500).json({ error: '기록을 불러오지 못했습니다: ' + e.message });
  }
}

/** 룰렛 세부 규칙 저장 — 리더·웹마스터만. 누른 그 순간부터 먹는다. */
async function rulesSave(req, res, b) {
  const me = await requireAdmin(req, res);
  if (!me) return;
  try {
    await ensureMeta(null);
    const apart = cleanApart(Array.isArray(b.apart) ? b.apart : []);
    const skip = [...new Set(
      (Array.isArray(b.skip) ? b.skip : [])
        .map(x => String(x || '').trim()).filter(Boolean)
    )].slice(0, HOST_SKIP_MAX);
    const spread = [...new Set(
      (Array.isArray(b.spread) ? b.spread : [])
        .map(x => String(x || '').trim()).filter(Boolean)
    )].slice(0, SPREAD_MAX);

    // 명단에 없는 아이디는 돌려보낸다. 오타가 나면 아무 일도 안 일어나는데
    // 화면에 표시를 안 남기는 규칙이라 **틀린 줄도 모른 채** 지나간다.
    const names = [...new Set([...apart.flat(), ...skip, ...spread])];
    if (names.length) {
      const found = new Set((await q(
        `SELECT handle FROM players WHERE handle = ANY($1)`, [names])).map(r => r.handle));
      const bad = names.filter(h => !found.has(h));
      if (bad.length) {
        return res.status(400).json({ error: '명단에 없는 아이디입니다: ' + bad.join(', ') });
      }
    }

    await q(
      `INSERT INTO app_meta (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [RULES_KEY, JSON.stringify({ apart, skip, spread })]
    );
    // 기록에는 **개수만** 남긴다 — 감사 기록도 누가 찍히면 안 된다.
    await audit(me, 'roulette_rules', { apart: apart.length, skip: skip.length, spread: spread.length });
    const now = await loadRules(null);
    res.status(200).json({ ok: true, cfg: { apart: now.apart, skip: now.skipNames, spread: now.spreadNames } });
  } catch (e) {
    res.status(500).json({ error: '저장하지 못했습니다: ' + e.message });
  }
}

/**
 * POST {action:'hostVoid', id} — 그 판 하나만 없앤다.
 *
 * 잘못 돌렸을 때 쓴다. 판을 지우면 **그 판에서 호스트로 뽑혔던 사람이 오늘 다시
 * 뽑힐 수 있게 된다** — hostCountToday() 가 오늘 밤(18시 기준) 의 host_draws 를
 * 세어 호스트를 뒤로 미루기 때문이다. 지우면 그 셈에서 빠진다.
 *
 * 결과까지 올린 판은 막는다. 여기서 지워도 경기와 점수는 리폿에 그대로 남아,
 * 지운 줄 모르고 순위가 왜 그런지 설명할 길이 없어진다. 그 경우에는 리폿에서
 * 먼저 경기를 취소해야 한다.
 */
async function hostVoid(req, res, b) {
  const me = await requireStaff(req, res);
  if (!me) return;

  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '어떤 판인지 알 수 없습니다.' });
  }

  try {
    await ensureHostDraws();
    const out = await tx(async (c) => {
      const { rows } = await c.query(`SELECT * FROM host_draws WHERE id = $1 FOR UPDATE`, [id]);
      if (!rows.length) throw new Error('이미 없는 판입니다.');
      const d = rowToDraw(rows[0]);
      const done = d.pairs.filter(p => p.result);
      if (done.length) {
        throw new Error('결과를 올린 판은 무효로 할 수 없습니다. 리폿에서 그 경기를 먼저 취소해주세요.');
      }
      await c.query(`DELETE FROM host_draws WHERE id = $1`, [id]);
      // 이 판에서 호스트였던 사람들 — 오늘 다시 뽑힐 수 있게 된다
      const hosts = d.teams.map(t => (t.order || [])[0]).filter(Boolean);
      return { ts: d.ts, hosts, teams: d.teams };
    });

    await audit(me, 'host_void', { id, ts: out.ts, hosts: out.hosts });
    res.status(200).json({ ok: true, hosts: out.hosts });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/**
 * POST {action:'hostClear'} — 뽑기 기록을 통째로 비운다.
 *
 * 시험 삼아 돌려본 것들을 치우려고 둔 길이다. 되돌릴 수 없다.
 *
 * 경기 기록(matches)과 점수는 건드리지 않는다. 결과까지 올린 판이 있으면
 * 그 경기는 리폿에 그대로 남아 있다 — 점수를 되돌리려면 리폿에서 따로
 * 취소해야 한다. 여기서 같이 지우면 지운 줄 모르고 순위가 틀어진다.
 */
async function hostClear(req, res, b) {
  // 되돌릴 수 없는 일이라 리더·웹마스터만. 화면에서 단추를 감추는 것만으로는
  // 요청이 그대로 통한다.
  const me = await requireAdmin(req, res);
  if (!me) return;

  try {
    await ensureHostDraws();
    const before = await q(`SELECT count(*)::int AS n FROM host_draws`);
    const n = before[0].n;

    // 결과까지 올린 판이 섞여 있으면 한 번 더 확인받는다. 화면에서 보여준
    // 숫자와 지금 숫자가 다르면(그 사이 누가 돌렸으면) 멈춘다.
    const expect = b.expect == null ? null : Number(b.expect);
    if (expect != null && expect !== n) {
      return res.status(409).json({
        error: `그 사이 기록이 바뀌었습니다 (${expect}건 → ${n}건) · 새로고침한 뒤 다시 눌러주세요.`,
      });
    }

    // 네 팀짜리는 결과가 pairs 안에 들어 있다. 옛 칸만 보면 세지 못한다.
    const withResult = await q(
      `SELECT count(*)::int AS n FROM host_draws
        WHERE result IS NOT NULL
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(pairs, '[]'::jsonb)) e
                       WHERE e->>'result' IS NOT NULL)`
    );
    await q(`DELETE FROM host_draws`);
    await audit(me, 'host_clear', { removed: n, withResult: withResult[0].n });
    res.status(200).json({ ok: true, removed: n, withResult: withResult[0].n });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/* ---------- 사다리 타기 ---------- */

/** 한 번에 태울 수 있는 인원. 두 팀에 똑같이 나누므로 짝수만 받는다. */
const LADDER_SIZES = [2, 4, 6, 8];

/**
 * 가로줄 수와 얼마나 촘촘히 놓을지.
 *
 * 처음에는 많이 섞일수록 공평하다고 여겨 줄 n*2 칸에 절반 확률로 놓았다.
 * 8명이면 가로줄이 40개 가까이 생겨 그림이 알아볼 수 없는 그물이 됐다 —
 * 눈으로 따라갈 수 없으면 사다리를 그려 보여주는 뜻이 없다.
 *
 * 그런데 **공평함은 가로줄 수와 아무 상관이 없다.** 서는 차례도 섞고 바닥의
 * 팀표도 섞으므로, 가로줄이 하나도 없어도 각자 A 에 걸릴 확률은 정확히 절반이다.
 * 가로줄이 하는 일은 그 뽑기를 눈으로 볼 수 있게 하는 것뿐이다.
 * 4만 번씩 재어 보니 40개일 때나 13개일 때나 49.7~50.3% 로 같았다.
 * 그래서 보기 좋은 쪽으로 줄였다.
 */
const LADDER_ROWS = (n) => Math.max(6, n);
const LADDER_RUNG_PCT = 30;

/**
 * 가로줄을 놓는다. 한 줄(row)에는 서로 닿지 않는 가로줄만 놓는다 —
 * 두 개가 이어져 있으면 따라 내려갈 때 어디로 가는지 모호해진다.
 */
function makeRungs(legs, rows) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < legs - 1) {
      // 놓았으면 다음 칸은 건너뛴다 (가로줄이 이어지지 않게)
      if (randomInt(100) < LADDER_RUNG_PCT) { out.push([r, c]); c += 2; }
      else c += 1;
    }
  }
  return out;
}

/** 위에서 i 번 줄로 내려가면 바닥 몇 번 칸에 닿는가 */
function walk(i, legs, rungs) {
  let at = i;
  const rows = rungs.reduce((m, [r]) => Math.max(m, r), -1) + 1;
  for (let r = 0; r < rows; r++) {
    if (rungs.some(([rr, cc]) => rr === r && cc === at)) at += 1;
    else if (rungs.some(([rr, cc]) => rr === r && cc === at - 1)) at -= 1;
  }
  return at;
}

/**
 * POST {action:'ladder', entries:[handle...]}
 *
 * 고른 사람을 사다리에 세우고 바닥 칸의 절반은 A, 절반은 B 로 둔다.
 * 서는 차례도 섞는다 — 고른 차례 그대로 세우면 누가 어디 설지 미리 보인다.
 */
async function ladderDraw(req, res, b) {
  const me = await requireUser(req, res);
  if (!me) return;
  try {
    await ensureLadder();
    // syncSeason() 은 지금 열려 있는 시즌 하나를 그대로 돌려준다
    // (ensureSeason 처럼 {current} 로 싸서 주지 않는다). 첫 배포 직전이면 null.
    const season = await syncSeason();
    const entries = [...new Set((b.entries || []).map(h => String(h).trim()).filter(Boolean))];
    if (!LADDER_SIZES.includes(entries.length)) {
      return res.status(400).json({
        error: `${LADDER_SIZES.join('·')}명 중에서 고를 수 있습니다 · 지금 ${entries.length}명`,
      });
    }

    const rows = await q(
      `SELECT handle FROM players WHERE handle = ANY($1)`, [entries]
    );
    const found = new Set(rows.map(r => r.handle));
    const missing = entries.filter(h => !found.has(h));
    if (missing.length) {
      return res.status(400).json({ error: '명단에 없는 선수입니다: ' + missing.join(', ') });
    }

    const legs = shuffle([...entries]);
    const n = legs.length;
    const rungs = makeRungs(n, LADDER_ROWS(n));

    // 바닥 칸의 팀표도 섞는다.
    //
    // 앞 절반을 A, 뒤 절반을 B 로 박아두면 **왼쪽 줄이 유리해진다**. 사다리를
    // 따라 내려가는 길은 한 칸씩만 옮겨 다니는 걸음이라 멀리 가기 어렵고,
    // 그래서 왼쪽에서 출발하면 왼쪽에 닿기 쉽다. 4만 번 돌려 보니 8명일 때
    // 맨 왼쪽 줄의 A 확률이 77.7%, 맨 오른쪽이 22.9% 였다.
    // 팀표를 섞으면 줄 위치와 팀이 무관해진다 — 같은 조건에서 49.7~50.3%.
    // 이 섞기가 공평함을 혼자 떠받치고 있다. 가로줄은 그걸 눈에 보이게 할 뿐이다.
    const labels = shuffle([...Array(n / 2).fill('A'), ...Array(n / 2).fill('B')]);
    const result = legs.map((h, i) => {
      const slot = walk(i, n, rungs);
      return { handle: h, slot, team: labels[slot] };
    });

    const ts = Date.now();
    const ins = await q(
      `INSERT INTO ladder_draws (ts, drawn_by, season, legs, rungs, result, labels)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [ts, me, season ? season.id : null,
       JSON.stringify(legs), JSON.stringify(rungs), JSON.stringify(result),
       JSON.stringify(labels)]
    );
    const draw = rowToLadder(ins[0]);
    await audit(me, 'ladder_draw', {
      id: draw.id,
      a: result.filter(r => r.team === 'A').map(r => r.handle),
      b: result.filter(r => r.team === 'B').map(r => r.handle),
    });
    res.status(200).json({ ok: true, draw });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}

/** 지난 사다리들. 여러 번 돌린 것이 그대로 보여야 한다. */
async function ladderLog(req, res, b) {
  await ensureLadder();
  const per = 10;
  const page = Math.max(1, Number(b.page) || 1);
  const [{ n }] = await q(`SELECT count(*)::int AS n FROM ladder_draws`);
  const rows = await q(
    `SELECT * FROM ladder_draws ORDER BY ts DESC LIMIT $1 OFFSET $2`,
    [per, (page - 1) * per]
  );
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    draws: rows.map(rowToLadder),
    total: n, per, page, pages: Math.max(1, Math.ceil(n / per)),
  });
}

/**
 * 잘못 탄 사다리를 무효로 — 관리자 이상. 줄은 지우지 않고 표시만 남긴다.
 *
 * 룰렛의 hostVoid 와 같은 문이다. 한때 웹마스터 이상으로 좁혀 두었는데,
 * 사다리는 경기 중에 쓰는 것이라 잘못 탔으면 그 자리에서 물러야 한다 —
 * 점수를 건드리는 일도 아니고 기록이 지워지지도 않으므로 좁혀둘 까닭이 없었다.
 */
async function ladderVoid(req, res, b) {
  const me = await requireStaff(req, res);
  if (!me) return;
  await ensureLadder();
  const id = Number(b.id);
  const rows = await q(
    `UPDATE ladder_draws SET voided_at = $1, voided_by = $2
      WHERE id = $3 AND voided_at IS NULL RETURNING *`,
    [Date.now(), me, id]
  );
  if (!rows.length) return res.status(404).json({ error: '이미 무효로 한 사다리입니다.' });
  await audit(me, 'ladder_void', { id });
  res.status(200).json({ ok: true, draw: rowToLadder(rows[0]) });
}
