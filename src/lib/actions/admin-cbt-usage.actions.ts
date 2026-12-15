'use server'

import { createServiceClient } from '@/lib/supabase/service'
import { requireAdmin } from '@/lib/services/cbt-access.service'
import { fetchAll, loadEmails } from '@/lib/services/cbt-leaderboard.service'

export interface SegmentStats {
  registered: number
  practising: number // students with at least one test started in the period
  sessionsStarted: number
  sessionsCompleted: number
  avgScore: number
  passRate: number
  avgMinutes: number
}

export interface UsageStudentRow {
  id: string
  name: string
  email: string
  type: 'jambite' | 'university'
  institutions: string[]
  courses: string[]
  joinedAt: string
  sessionsCompleted: number
  avgScore: number
  bestScore: number
  lastActive: string | null
}

export interface CbtUsageData {
  periodDays: number | null
  jambite: SegmentStats
  university: SegmentStats
  daily: Array<{ date: string; jambite: number; university: number }>
  subjects: Array<{ title: string; sessions: number; students: number; avgScore: number; jambiteSessions: number }>
  weakTopics: Array<{ subject: string; topic: string; answered: number; accuracy: number }>
  demandCourses: Array<{ label: string; count: number }>
  demandInstitutions: Array<{ label: string; count: number }>
  jambiteStudents: UsageStudentRow[]
}

const round1 = (n: number) => Math.round(n * 10) / 10
const clean = (v?: string | null) => (v ?? '').trim().replace(/\s+/g, ' ')

function tally(values: string[]) {
  const map = new Map<string, { label: string; count: number }>()
  values.map(clean).filter(Boolean).forEach((v) => {
    const k = v.toLowerCase()
    const cur = map.get(k) ?? { label: v, count: 0 }
    cur.count += 1
    map.set(k, cur)
  })
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 10)
}

/** CBT usage and statistics, split by Jambites and university students. Admin only. */
export async function getCbtUsage(periodDays: number | null = 30) {
  try {
    await requireAdmin()
    const service = createServiceClient()
    const since = periodDays ? new Date(Date.now() - periodDays * 86_400_000).toISOString() : null

    // 1. Everyone registered as a student, with their type
    const students = await fetchAll<Record<string, any>>((from, to) =>
      service
        .from('profiles')
        .select('id, first_name, last_name, student_type, jamb_institution_1, jamb_institution_2, jamb_course_1, jamb_course_2, created_at')
        .eq('role', 'student')
        .order('created_at', { ascending: false })
        .range(from, to)
    )
    const typeOf = new Map<string, 'jambite' | 'university'>()
    students.forEach((s) => typeOf.set(s.id, s.student_type === 'jambite' ? 'jambite' : 'university'))

    // 2. Practice sessions in the period
    const sessions = await fetchAll<Record<string, any>>((from, to) => {
      let q = service
        .from('cbt_practice_sessions')
        .select('id, student_id, course_id, status, score_percentage, passed, time_taken_seconds, started_at, completed_at')
        .order('started_at', { ascending: false })
        .range(from, to)
      if (since) q = q.gte('started_at', since)
      return q
    })

    const seg = (type: 'jambite' | 'university'): SegmentStats => {
      const mine = sessions.filter((s) => typeOf.get(s.student_id) === type)
      const done = mine.filter((s) => s.status === 'completed')
      const timed = done.filter((s) => s.time_taken_seconds)
      return {
        registered: students.filter((s) => typeOf.get(s.id) === type).length,
        practising: new Set(mine.map((s) => s.student_id)).size,
        sessionsStarted: mine.length,
        sessionsCompleted: done.length,
        avgScore: done.length ? round1(done.reduce((a, s) => a + Number(s.score_percentage || 0), 0) / done.length) : 0,
        passRate: done.length ? round1((done.filter((s) => s.passed).length / done.length) * 100) : 0,
        avgMinutes: timed.length ? round1(timed.reduce((a, s) => a + s.time_taken_seconds, 0) / timed.length / 60) : 0,
      }
    }

    // 3. Daily trend (tests started per day)
    const dayCount = periodDays ?? 30
    const daily: CbtUsageData['daily'] = []
    for (let i = dayCount - 1; i >= 0; i--) {
      daily.push({ date: new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10), jambite: 0, university: 0 })
    }
    const dayIndex = new Map(daily.map((d, i) => [d.date, i]))
    sessions.forEach((s) => {
      const i = dayIndex.get(String(s.started_at).slice(0, 10))
      const t = typeOf.get(s.student_id)
      if (i !== undefined && t) daily[i][t] += 1
    })

    // 4. By subject
    const courseIds = [...new Set(sessions.map((s) => s.course_id).filter(Boolean))]
    const { data: courses } = courseIds.length
      ? await service.from('cbt_courses').select('id, course_title').in('id', courseIds)
      : { data: [] as any[] }
    const titleOf = new Map((courses ?? []).map((c: any) => [c.id as string, c.course_title as string]))
    const bySubject = new Map<string, { title: string; sessions: number; students: Set<string>; scoreSum: number; done: number; jamb: number }>()
    sessions.forEach((s) => {
      const cur = bySubject.get(s.course_id) ?? { title: titleOf.get(s.course_id) ?? 'Subject', sessions: 0, students: new Set<string>(), scoreSum: 0, done: 0, jamb: 0 }
      cur.sessions += 1
      cur.students.add(s.student_id)
      if (s.status === 'completed') {
        cur.done += 1
        cur.scoreSum += Number(s.score_percentage || 0)
      }
      if (typeOf.get(s.student_id) === 'jambite') cur.jamb += 1
      bySubject.set(s.course_id, cur)
    })
    const subjects = [...bySubject.values()]
      .map((v) => ({ title: v.title, sessions: v.sessions, students: v.students.size, avgScore: v.done ? round1(v.scoreSum / v.done) : 0, jambiteSessions: v.jamb }))
      .sort((a, b) => b.sessions - a.sessions)

    // 5. Weakest topics among Jambites (latest 1500 completed Jambite tests)
    const jambSessionIds = sessions.filter((s) => s.status === 'completed' && typeOf.get(s.student_id) === 'jambite').slice(0, 1500).map((s) => s.id as string)
    const weakTopics: CbtUsageData['weakTopics'] = []
    if (jambSessionIds.length) {
      const subjectOfSession = new Map(sessions.map((s) => [s.id as string, titleOf.get(s.course_id) ?? 'Subject']))
      const qRows: Record<string, any>[] = []
      const aRows: Record<string, any>[] = []
      for (let i = 0; i < jambSessionIds.length; i += 100) {
        const chunk = jambSessionIds.slice(i, i + 100)
        qRows.push(...(await fetchAll<Record<string, any>>((f, t) => service.from('cbt_session_questions').select('session_id, question_id, topic_name').in('session_id', chunk).range(f, t))))
        aRows.push(...(await fetchAll<Record<string, any>>((f, t) => service.from('cbt_session_answers').select('session_id, question_id, is_correct').in('session_id', chunk).range(f, t))))
      }
      const topicOf = new Map(qRows.map((q) => [`${q.session_id}:${q.question_id}`, clean(q.topic_name)]))
      const agg = new Map<string, { subject: string; topic: string; answered: number; correct: number }>()
      aRows.forEach((a) => {
        const topic = topicOf.get(`${a.session_id}:${a.question_id}`)
        if (!topic) return
        const subject = subjectOfSession.get(a.session_id) ?? 'Subject'
        const k = `${subject}:${topic.toLowerCase()}`
        const cur = agg.get(k) ?? { subject, topic, answered: 0, correct: 0 }
        cur.answered += 1
        if (a.is_correct) cur.correct += 1
        agg.set(k, cur)
      })
      ;[...agg.values()]
        .filter((t) => t.answered >= 20)
        .map((t) => ({ subject: t.subject, topic: t.topic, answered: t.answered, accuracy: round1((t.correct / t.answered) * 100) }))
        .sort((a, b) => a.accuracy - b.accuracy)
        .slice(0, 10)
        .forEach((t) => weakTopics.push(t))
    }

    // 6. What Jambites want to study / where (from sign-up choices)
    const jambProfiles = students.filter((s) => typeOf.get(s.id) === 'jambite')
    const demandCourses = tally(jambProfiles.flatMap((p) => [p.jamb_course_1, p.jamb_course_2]))
    const demandInstitutions = tally(jambProfiles.flatMap((p) => [p.jamb_institution_1, p.jamb_institution_2]))

    // 7. Per-Jambite activity (all-time completed tests)
    const allDone = await fetchAll<Record<string, any>>((f, t) =>
      service.from('cbt_practice_sessions').select('student_id, score_percentage, completed_at').eq('status', 'completed').range(f, t)
    )
    const perStudent = new Map<string, { n: number; sum: number; best: number; last: string | null }>()
    allDone.forEach((s) => {
      if (typeOf.get(s.student_id) !== 'jambite') return
      const cur = perStudent.get(s.student_id) ?? { n: 0, sum: 0, best: 0, last: null }
      const sc = Number(s.score_percentage || 0)
      cur.n += 1
      cur.sum += sc
      cur.best = Math.max(cur.best, sc)
      if (s.completed_at && (!cur.last || s.completed_at > cur.last)) cur.last = s.completed_at
      perStudent.set(s.student_id, cur)
    })
    const emails = await loadEmails(service, jambProfiles.slice(0, 3000).map((p) => p.id))
    const jambiteStudents: UsageStudentRow[] = jambProfiles.slice(0, 3000).map((p) => {
      const st = perStudent.get(p.id)
      return {
        id: p.id,
        name: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || 'Student',
        email: emails.get(p.id) ?? '',
        type: 'jambite' as const,
        institutions: [p.jamb_institution_1, p.jamb_institution_2].map(clean).filter(Boolean),
        courses: [p.jamb_course_1, p.jamb_course_2].map(clean).filter(Boolean),
        joinedAt: p.created_at,
        sessionsCompleted: st?.n ?? 0,
        avgScore: st ? round1(st.sum / st.n) : 0,
        bestScore: st ? round1(st.best) : 0,
        lastActive: st?.last ?? null,
      }
    })
    jambiteStudents.sort((a, b) => (b.lastActive ?? '').localeCompare(a.lastActive ?? '') || b.joinedAt.localeCompare(a.joinedAt))

    const data: CbtUsageData = {
      periodDays,
      jambite: seg('jambite'),
      university: seg('university'),
      daily,
      subjects,
      weakTopics,
      demandCourses,
      demandInstitutions,
      jambiteStudents,
    }
    return { success: true as const, data }
  } catch (error) {
    console.error('[getCbtUsage]', error)
    return { success: false as const, error: (error as Error).message || 'Failed to load usage', data: null }
  }
}
