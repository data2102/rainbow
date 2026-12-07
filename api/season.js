import { q, methodGuard, rowToMatch } from './_lib.js';
import { syncSeason, rowToSeason } from './_season.js';

/** 월간 결산 표에 보여줄 등수 */
const SUMMARY_TOP = 10;

/**
 * GET /api/season          → 시즌 목록(진행 중 + 마감된 달)
 * GET /api/season?id=2026-09 → 그 달의 전체 순위와 경기 기록
 */
export default async function handler(req, res) {
  if (!methodGuard(req, res, ['GET'])) return;
  try {
    const current = await syncSeason();
    const id = (req.query && req.query.id) || null;

    res.setHeader('Cache-Control', 'no-store');
    const who = (req.query && req.query.career) || null;
    if (who) {
      const card = await career(String(who), current);
      // 명단에도 지난 기록에도 없는 이름이다. 서버 잘못이 아니므로 404 로 알린다.
      if (!card) return res.status(404).json({ error: '기록이 없는 아이디입니다.' });
      return res.status(200).json(card);
    }
    if (id) return res.status(200).json(await detail(id, current));

    // 명예의 전당에 쓸 지난 달 1·2·3위. 마감할 때 이미 저장해 둔 값이라
    // 다시 세지 않는다 — 쿼리 한 번이 늘 뿐이고 그마저 세 줄씩이다.
    const [seasons, counts, tops] = await Promise.all([
      q(`SELECT * FROM seasons ORDER BY starts_at DESC`),
      q(`SELECT season, count(*)::int AS n FROM matches WHERE season IS NOT NULL GROUP BY season`),
      q(`SELECT season_id, rank, handle, clan, point, wins, losses
           FROM season_standings WHERE rank <= 3 ORDER BY season_id, rank`),
    ]);
    const matchCount = new Map(counts.map(r => [r.season, r.n]));
    const top3 = new Map();
    for (const r of tops) {
      if (!top3.has(r.season_id)) top3.set(r.season_id, []);
      top3.get(r.season_id).push({
        rank: r.rank, handle: r.handle, clan: r.clan,
        point: r.point, wins: r.wins, losses: r.losses,
      });
    }

    res.status(200).json({
      current,
      top: SUMMARY_TOP,
      seasons: seasons.map(r => ({
        ...rowToSeason(r),
        matches: matchCount.get(r.id) || 0,
        top3: top3.get(r.id) || [],
      })),
    });
  } catch (e) {
    res.status(500).json({ error: '시즌 조회 실패: ' + e.message });
  }
}

/**
 * 지난 달 화면을 그리는 데 필요한 것을 한 번에 준다.
 * 진행 중인 달은 /api/state 가 실시간으로 주므로 여기서 순위를 만들지 않는다.
 */
async function detail(id, current) {
  const [rows, standings, matches] = await Promise.all([
    q(`SELECT * FROM seasons WHERE id = $1`, [id]),
    q(`SELECT * FROM season_standings WHERE season_id = $1 ORDER BY rank`, [id]),
    q(`SELECT * FROM matches WHERE season = $1 ORDER BY ts ASC`, [id]),
  ]);
  if (!rows.length) throw new Error('없는 시즌입니다: ' + id);

  return {
    current,
    season: rowToSeason(rows[0]),
    players: standings.map(r => ({
      rank: r.rank,
      handle: r.handle,
      clan: r.clan,
      point: r.point,
      wins: r.wins,
      losses: r.losses,
      streak: r.streak,
    })),
    matches: matches.map(rowToMatch),
  };
}

/**
 * 한 사람의 전체 누적 성적.
 *
 * 순위표는 달마다 0 에서 다시 시작한다. 그래서 "이 사람이 지금까지 몇 승을
 * 했나"는 어느 한 달만 봐서는 알 수 없다. 마감된 달은 season_standings 에
 * 그대로 남아 있고, 진행 중인 달은 players 에 있다 — 둘을 더하면 전체다.
 * (마감할 때 players 를 0 으로 되돌리므로 겹쳐 세지 않는다)
 */
/**
 * 선수 카드.
 *
 * 포인트·전적·등수는 모든 달을 더한 값이고, 궁합은 이번 달 것만 본다.
 * 궁합은 "요즘 누구와 잘 맞는가"를 보려는 것이라 반 년 치가 섞이면
 * 읽을 수가 없다. 달이 바뀌면 다시 0 부터 쌓인다.
 */
async function career(handle, current) {
  const seasonId = current ? current.id : null;
  const [totals, month, mine, mate, byMonth] = await Promise.all([
    // 모두의 누적 점수. 등수를 매기려면 남들 것도 있어야 한다.
    //
    // 지금 명단에 있는 사람만 센다. 경기 기록은 계정을 지워도 남으므로
    // (지난 랭킹이 어긋나지 않도록) 그대로 두면 탈퇴한 사람이 등수에도,
    // 궁합에도 계속 나온다. 순위 페이지는 이미 명단만 보고 있으니
    // 이 카드도 같은 것을 봐야 한다.
    q(`SELECT handle,
              sum(point)::int  AS point,
              sum(wins)::int   AS wins,
              sum(losses)::int AS losses
         FROM ( SELECT handle, point, wins, losses FROM season_standings
                 WHERE handle IN (SELECT handle FROM players)
                UNION ALL
                SELECT handle, point, wins, losses FROM players ) t
        GROUP BY handle`),
    // 이번 달 성적. players 표가 곧 이번 달이다 — 달을 닫을 때 지난 성적은
    // season_standings 로 옮기고 여기를 0 으로 되돌린다.
    q(`SELECT handle, point, wins, losses FROM players`),
    q(`SELECT handle, clan FROM players WHERE handle = $1`, [handle]),
    // 이 사람이 낀 이번 달 경기만 가져온다. 취소된 경기는 점수가 되돌려진
    // 경기다. 시즌 제도를 켜기 전 기록은 season 이 비어 있다.
    q(`SELECT winners, losers FROM matches
        WHERE voided_at IS NULL
          AND season ${seasonId ? '= $2' : 'IS NULL'}
          AND (winners @> jsonb_build_array(jsonb_build_object('handle', $1::text))
               OR losers @> to_jsonb($1::text))`,
      seasonId ? [handle, seasonId] : [handle]),
    // 달마다의 성적. 카드에 그리는 작은 꺾은선용이다 — 마감할 때 저장해 둔
    // 값이라 다시 세지 않는다. 이번 달은 아직 여기 없으므로 players 로 잇는다.
    q(`SELECT s.id, s.label, s.starts_at,
              st.point, st.wins, st.losses, st.rank
         FROM seasons s
         JOIN season_standings st ON st.season_id = s.id AND st.handle = $1
        ORDER BY s.starts_at ASC`, [handle]),
  ]);

  const me = totals.find(t => t.handle === handle);
  if (!me) return null;

  // 승률 등수는 경기를 치른 사람끼리만 매긴다. 0전 0승을 100% 로 두거나
  // 0% 로 두면 둘 다 사실이 아니다.
  // 화면에 보이는 값(소수 첫째 자리)으로 견준다 — 같은 55.6% 인데 등수가
  // 다르면 보는 사람이 납득할 수가 없다.
  const pctOf = (t) => {
    const g = t.wins + t.losses;
    return g ? Math.round((t.wins / g) * 1000) / 10 : null;
  };

  /** 한 묶음(이번 달 또는 누적) 안에서 이 사람이 몇 등인가 */
  const standOf = (rows) => {
    const mineRow = rows.find(t => t.handle === handle)
      || { handle, point: 0, wins: 0, losses: 0 };
    const played = rows.filter(t => t.wins + t.losses > 0);
    const myPct = pctOf(mineRow);
    return {
      point: mineRow.point,
      wins: mineRow.wins,
      losses: mineRow.losses,
      // 같은 점수는 같은 등수다
      rank: rows.filter(t => t.point > mineRow.point).length + 1,
      tied: rows.filter(t => t.point === mineRow.point).length > 1,
      of: rows.length,
      ratioRank: myPct == null ? null : played.filter(t => pctOf(t) > myPct).length + 1,
      ratioTied: myPct == null ? false : played.filter(t => pctOf(t) === myPct).length > 1,
      ratioOf: played.length,
    };
  };

  const all = standOf(totals);
  const now = standOf(month);
  const { rank, tied, ratioRank, ratioTied } = all;

  // 같은 편으로 몇 번 뛰었고 그중 몇 번 이겼는가.
  // 늦은 참석자는 어느 편도 아니어서 세지 않는다.
  // 명단에서 빠진 사람도 세지 않는다 — 없는 사람과의 궁합은 쓸 데가 없다.
  const roster = new Set(totals.map(t => t.handle));
  const map = new Map();
  for (const m of mate) {
    const win = (m.winners || []).map(w => w.handle);
    const lose = m.losers || [];
    const won = win.includes(handle);
    const side = won ? win : (lose.includes(handle) ? lose : null);
    if (!side) continue;
    for (const h of side) {
      if (h === handle || !roster.has(h)) continue;
      const st = map.get(h) || { handle: h, games: 0, wins: 0 };
      st.games += 1;
      if (won) st.wins += 1;
      map.set(h, st);
    }
  }

  // 맨 위 칸들은 예전 화면도 읽을 수 있게 누적 값을 그대로 둔다.
  // 두 기간을 함께 보여주는 화면은 total·month 를 본다.
  return {
    handle,
    clan: (mine[0] && mine[0].clan) || '',
    point: all.point,
    wins: all.wins,
    losses: all.losses,
    rank,
    tied,
    of: all.of,
    ratioRank,
    ratioTied,
    ratioOf: all.ratioOf,
    total: all,
    month: now,
    // 지난 달들 + 이번 달. 한 달이라도 뛴 달만 담는다.
    months: [
      ...byMonth.map(r => ({
        id: r.id, label: r.label, point: r.point,
        wins: r.wins, losses: r.losses, rank: r.rank,
      })),
      ...(current ? [{
        id: current.id, label: current.label, point: now.point,
        wins: now.wins, losses: now.losses, rank: now.rank, live: true,
      }] : []),
    ],
    mates: [...map.values()],
  };
}
