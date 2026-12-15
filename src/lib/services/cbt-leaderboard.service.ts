import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Leaderboard maths, computed live from completed practice sessions.
 * It no longer depends on bundles or subscriptions, so free practice counts too.
 */

/** Sessions shorter than this don't count, so 2-question "tests" can't game the board */
export const MIN_QUESTIONS_FOR_RANKING = 10;
/** Tests taken beyond this no longer add to the activity boost */
export const ACTIVITY_CAP = 10;

export interface ScoredSession {
  student_id: string;
  course_id: string;
  score_percentage: number;
  time_taken_seconds: number | null;
  completed_at: string | null;
}

export interface RankedStudent {
  studentId: string;
  totalSessions: number;
  averageScore: number;
  averageTime: number;
  performanceScore: number;
  lastSessionAt: string;
}

/** Performance = average score, with a small boost (up to +40% of the gap) for taking more tests */
export function performanceScore(avgScore: number, sessions: number): number {
  const activity = Math.min(sessions, ACTIVITY_CAP) / ACTIVITY_CAP;
  return Math.round(avgScore * (0.6 + 0.4 * activity) * 100) / 100;
}

/** "Chinedu Okafor" -> "Chinedu O." — leaderboards are visible to other students */
export function publicName(first?: string | null, last?: string | null): string {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (!f && !l) return 'Student';
  return l ? `${f} ${l.charAt(0).toUpperCase()}.`.trim() : f;
}

/** PostgREST caps responses at 1000 rows, so page through */
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 50_000): Promise<T[]> {
  const out: T[] = [];
  const size = 1000;
  for (let from = 0; from < max; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return out;
}

export async function loadScoredSessions(
  service: SupabaseClient,
  opts: { courseId?: string | null; dateFrom?: string }
): Promise<ScoredSession[]> {
  const rows = await fetchAll<Record<string, any>>((from, to) => {
    let q = service
      .from('cbt_practice_sessions')
      .select('student_id, course_id, score_percentage, time_taken_seconds, completed_at')
      .eq('status', 'completed')
      .eq('mode', 'exam') // study mode shows answers as you go, so it isn't ranked
      .gte('total_questions', MIN_QUESTIONS_FOR_RANKING)
      .order('completed_at', { ascending: false })
      .range(from, to);
    if (opts.courseId && opts.courseId !== 'all') q = q.eq('course_id', opts.courseId);
    if (opts.dateFrom) q = q.gte('completed_at', opts.dateFrom);
    return q;
  });
  return rows.map((r) => ({
    student_id: r.student_id,
    course_id: r.course_id,
    score_percentage: Number(r.score_percentage) || 0,
    time_taken_seconds: r.time_taken_seconds ?? null,
    completed_at: r.completed_at ?? null,
  }));
}

export function rankStudents(sessions: ScoredSession[]): RankedStudent[] {
  const byStudent = new Map<string, { n: number; score: number; time: number; timed: number; last: string }>();
  for (const s of sessions) {
    const cur = byStudent.get(s.student_id) ?? { n: 0, score: 0, time: 0, timed: 0, last: '' };
    cur.n += 1;
    cur.score += s.score_percentage;
    if (s.time_taken_seconds) {
      cur.time += s.time_taken_seconds;
      cur.timed += 1;
    }
    if (s.completed_at && s.completed_at > cur.last) cur.last = s.completed_at;
    byStudent.set(s.student_id, cur);
  }

  return [...byStudent.entries()]
    .map(([studentId, v]) => {
      const averageScore = Math.round((v.score / v.n) * 100) / 100;
      return {
        studentId,
        totalSessions: v.n,
        averageScore,
        averageTime: v.timed ? Math.round(v.time / v.timed) : 0,
        performanceScore: performanceScore(averageScore, v.n),
        lastSessionAt: v.last,
      };
    })
    .sort((a, b) => b.performanceScore - a.performanceScore || b.totalSessions - a.totalSessions || (a.averageTime || Infinity) - (b.averageTime || Infinity));
}

export async function loadProfiles(service: SupabaseClient, ids: string[], columns = 'id, first_name, last_name') {
  const map = new Map<string, Record<string, any>>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await service.from('profiles').select(columns).in('id', ids.slice(i, i + 200));
    (data ?? []).forEach((p: any) => map.set(p.id, p));
  }
  return map;
}

/** Emails live in the profiles_with_email view; returns an empty map if the view isn't available */
export async function loadEmails(service: SupabaseClient, ids: string[]) {
  const map = new Map<string, string>();
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await service.from('profiles_with_email').select('id, email').in('id', ids.slice(i, i + 200));
      if (error) return map;
      (data ?? []).forEach((p: any) => p.email && map.set(p.id, p.email));
    }
  } catch {}
  return map;
}
