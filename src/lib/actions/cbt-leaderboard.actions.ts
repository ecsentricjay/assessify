'use server'

import { createServiceClient } from '@/lib/supabase/service'
import { getAuthUserId, requireAdmin } from '@/lib/services/cbt-access.service'
import {
  loadScoredSessions,
  loadProfiles,
  loadEmails,
  rankStudents,
  publicName,
  MIN_QUESTIONS_FOR_RANKING,
} from '@/lib/services/cbt-leaderboard.service'

// ============================================
// TYPES
// ============================================

export interface LeaderboardEntry {
  rank: number
  studentId: string
  studentName: string
  totalSessions: number
  averageScore: number
  averageTime: number // in seconds
  performanceScore: number
  lastSessionAt: string
  isCurrentUser?: boolean
}

export interface LeaderboardStats {
  totalParticipants: number
  yourRank: number | null
  yourScore: number | null
  topScore: number
  averageScore: number
}

export interface MyLeaderboardPosition {
  onLeaderboard: boolean
  rank?: number
  totalSessions?: number
  averageScore?: number
  averageTime?: number
  performanceScore?: number
  totalParticipants?: number
  percentile?: number
}

export interface LeaderboardSubject {
  courseId: string
  title: string
  participantCount: number
}

const EMPTY_STATS: LeaderboardStats = { totalParticipants: 0, yourRank: null, yourScore: null, topScore: 0, averageScore: 0 }

// ============================================
// STUDENT-FACING
// ============================================

/** Subjects that have at least one ranked student, for the subject picker */
export async function getLeaderboardSubjects() {
  try {
    const service = createServiceClient()
    const sessions = await loadScoredSessions(service, {})

    const perCourse = new Map<string, Set<string>>()
    sessions.forEach((s) => {
      if (!perCourse.has(s.course_id)) perCourse.set(s.course_id, new Set())
      perCourse.get(s.course_id)!.add(s.student_id)
    })

    const ids = [...perCourse.keys()]
    const { data: courses } = ids.length
      ? await service.from('cbt_courses').select('id, course_title').in('id', ids)
      : { data: [] as any[] }
    const titles = new Map((courses ?? []).map((c: any) => [c.id as string, c.course_title as string]))

    const subjects: LeaderboardSubject[] = ids
      .map((id) => ({ courseId: id, title: titles.get(id) ?? 'Subject', participantCount: perCourse.get(id)!.size }))
      .sort((a, b) => b.participantCount - a.participantCount)

    const overall = new Set(sessions.map((s) => s.student_id)).size
    return { success: true as const, data: { subjects, overallParticipants: overall } }
  } catch (error) {
    console.error('[getLeaderboardSubjects]', error)
    return { success: false as const, error: 'Failed to load subjects', data: null }
  }
}

/**
 * Leaderboard for one subject (or 'all' = every subject combined), optionally limited to a period.
 * Computed live from completed exam-mode practice sessions, so free and paid practice both count.
 */
export async function getLeaderboard(options?: {
  courseId?: string
  limit?: number
  dateFrom?: string // ISO string
}) {
  try {
    const service = createServiceClient()
    const userId = await getAuthUserId()
    const limit = Math.min(options?.limit ?? 50, 500)

    const sessions = await loadScoredSessions(service, { courseId: options?.courseId, dateFrom: options?.dateFrom })
    const ranked = rankStudents(sessions)

    const top = ranked.slice(0, limit)
    const meIndex = userId ? ranked.findIndex((r) => r.studentId === userId) : -1
    const profileIds = new Set(top.map((r) => r.studentId))
    const profiles = await loadProfiles(service, [...profileIds])

    const leaderboard: LeaderboardEntry[] = top.map((r, i) => {
      const p = profiles.get(r.studentId)
      const isMe = r.studentId === userId
      return {
        rank: i + 1,
        studentId: r.studentId,
        studentName: isMe ? 'You' : publicName(p?.first_name, p?.last_name),
        totalSessions: r.totalSessions,
        averageScore: r.averageScore,
        averageTime: r.averageTime,
        performanceScore: r.performanceScore,
        lastSessionAt: r.lastSessionAt,
        isCurrentUser: isMe,
      }
    })

    const scores = ranked.map((r) => r.performanceScore)
    const stats: LeaderboardStats = ranked.length
      ? {
          totalParticipants: ranked.length,
          yourRank: meIndex >= 0 ? meIndex + 1 : null,
          yourScore: meIndex >= 0 ? ranked[meIndex].performanceScore : null,
          topScore: Math.max(...scores),
          averageScore: Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100,
        }
      : EMPTY_STATS

    const me: MyLeaderboardPosition =
      meIndex >= 0
        ? {
            onLeaderboard: true,
            rank: meIndex + 1,
            totalSessions: ranked[meIndex].totalSessions,
            averageScore: ranked[meIndex].averageScore,
            averageTime: ranked[meIndex].averageTime,
            performanceScore: ranked[meIndex].performanceScore,
            totalParticipants: ranked.length,
            percentile: Math.max(1, Math.round((1 - meIndex / ranked.length) * 100)),
          }
        : { onLeaderboard: false }

    return { success: true as const, data: { leaderboard, stats, me, minQuestions: MIN_QUESTIONS_FOR_RANKING }, error: null }
  } catch (error) {
    console.error('[getLeaderboard]', error)
    return { success: false as const, data: null, error: 'Failed to fetch leaderboard' }
  }
}

/** Current user's position (used by the small leaderboard preview card) */
export async function getMyLeaderboardPosition(courseId: string = 'all') {
  const res = await getLeaderboard({ courseId, limit: 1 })
  if (!res.success || !res.data) return { success: false as const, error: res.error ?? 'Failed', data: null }
  return { success: true as const, data: res.data.me, error: null }
}

// ============================================
// ADMIN
// ============================================

/** CSV of the top N (full names + student type). Admin only. */
export async function exportLeaderboardData(courseId: string = 'all', topN = 100) {
  try {
    await requireAdmin()
    const service = createServiceClient()
    const ranked = rankStudents(await loadScoredSessions(service, { courseId })).slice(0, topN)
    const profiles = await loadProfiles(service, ranked.map((r) => r.studentId), 'id, first_name, last_name, student_type')
    const emails = await loadEmails(service, ranked.map((r) => r.studentId))

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    let csv = 'Rank,Student Name,Email,Type,Tests,Avg Score %,Avg Time (min),Performance Score\n'
    ranked.forEach((r, i) => {
      const p = profiles.get(r.studentId)
      csv += [
        i + 1,
        esc(`${p?.first_name ?? ''} ${p?.last_name ?? ''}`.trim()),
        esc(emails.get(r.studentId)),
        p?.student_type === 'jambite' ? 'Jambite' : 'University',
        r.totalSessions,
        r.averageScore,
        Math.round(r.averageTime / 60),
        r.performanceScore,
      ].join(',') + '\n'
    })
    return { success: true as const, data: { csv }, error: null }
  } catch (error) {
    return { success: false as const, data: null, error: (error as Error).message || 'Failed to export' }
  }
}
