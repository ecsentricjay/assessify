'use client'

import { useEffect, useMemo, useState } from 'react'
import { Download, Search, Users, Target, GraduationCap, Loader2, AlertCircle } from 'lucide-react'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { getCbtUsage, type CbtUsageData, type SegmentStats } from '@/lib/actions/admin-cbt-usage.actions'

const PERIODS = [
  { label: 'Last 7 days', value: 7 },
  { label: 'Last 30 days', value: 30 },
  { label: 'Last 90 days', value: 90 },
] as const

type Filter = 'all' | 'active' | 'inactive'

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-2xl font-bold text-slate-900">{value}</p>
      {sub && <p className="text-xs text-slate-400">{sub}</p>}
    </div>
  )
}

function SegmentCard({ title, icon, tone, s }: { title: string; icon: React.ReactNode; tone: string; s: SegmentStats }) {
  const activation = s.registered ? Math.round((s.practising / s.registered) * 100) : 0
  return (
    <div className="rounded-xl border bg-white p-5">
      <div className={`mb-4 flex items-center gap-2 font-semibold ${tone}`}>
        {icon} {title}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Registered" value={s.registered} />
        <Stat label="Practised in period" value={s.practising} sub={`${activation}% of registered`} />
        <Stat label="Tests started" value={s.sessionsStarted} />
        <Stat label="Tests completed" value={s.sessionsCompleted} />
        <Stat label="Average score" value={`${s.avgScore}%`} />
        <Stat label="Pass rate" value={`${s.passRate}%`} sub={`avg ${s.avgMinutes} min / test`} />
      </div>
    </div>
  )
}

export default function CbtUsagePage() {
  const [days, setDays] = useState<number>(30)
  const [data, setData] = useState<CbtUsageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  useEffect(() => {
    setLoading(true)
    setError(null)
    getCbtUsage(days).then((res) => {
      if (res.success && res.data) setData(res.data)
      else setError(res.error ?? 'Failed to load')
      setLoading(false)
    })
  }, [days])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.jambiteStudents ?? []).filter((r) => {
      if (filter === 'active' && r.sessionsCompleted === 0) return false
      if (filter === 'inactive' && r.sessionsCompleted > 0) return false
      if (!q) return true
      return [r.name, r.email, ...r.institutions, ...r.courses].join(' ').toLowerCase().includes(q)
    })
  }, [data, search, filter])

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const header = 'Name,Email,Institutions,Courses,Joined,Tests completed,Avg score %,Best score %,Last active\n'
    const body = rows
      .map((r) =>
        [r.name, r.email, r.institutions.join(' / '), r.courses.join(' / '), r.joinedAt?.slice(0, 10), r.sessionsCompleted, r.avgScore, r.bestScore, r.lastActive?.slice(0, 10) ?? '']
          .map(esc)
          .join(',')
      )
      .join('\n')
    const url = URL.createObjectURL(new Blob([header + body], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `jambites-cbt-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">CBT Usage</h1>
            <p className="text-gray-600">Who is practising, how they are doing, and what Jambites want — works in free mode and with subscriptions.</p>
          </div>
          <div className="flex gap-2">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                onClick={() => setDays(p.value)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ${days === p.value ? 'bg-blue-600 text-white' : 'border border-gray-300 bg-white text-gray-600 hover:border-blue-400'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
            <AlertCircle className="h-5 w-5" /> {error}
          </div>
        )}

        {loading && !data && (
          <div className="flex items-center gap-2 py-20 text-gray-500">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading usage…
          </div>
        )}

        {data && (
          <div className={loading ? 'opacity-60 transition' : 'transition'}>
            <div className="grid gap-4 lg:grid-cols-2">
              <SegmentCard title="Jambites" tone="text-amber-600" icon={<Target className="h-5 w-5" />} s={data.jambite} />
              <SegmentCard title="University students" tone="text-blue-600" icon={<GraduationCap className="h-5 w-5" />} s={data.university} />
            </div>

            <section className="mt-6 rounded-xl border bg-white p-5">
              <h2 className="mb-4 font-semibold text-gray-900">Tests started per day</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.daily}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis dataKey="date" tickFormatter={(d) => String(d).slice(5)} fontSize={12} />
                    <YAxis allowDecimals={false} fontSize={12} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="jambite" name="Jambites" stroke="#f59e0b" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="university" name="University" stroke="#3b82f6" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <section className="rounded-xl border bg-white p-5">
                <h2 className="mb-3 font-semibold text-gray-900">Subjects</h2>
                {data.subjects.length === 0 ? (
                  <p className="text-sm text-gray-500">No tests in this period.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-gray-500">
                      <tr><th className="pb-2">Subject</th><th>Tests</th><th>Jambite</th><th>Students</th><th>Avg</th></tr>
                    </thead>
                    <tbody>
                      {data.subjects.map((s) => (
                        <tr key={s.title} className="border-t">
                          <td className="py-2 pr-2 font-medium text-gray-900">{s.title}</td>
                          <td>{s.sessions}</td>
                          <td>{s.jambiteSessions}</td>
                          <td>{s.students}</td>
                          <td>{s.avgScore}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              <section className="rounded-xl border bg-white p-5">
                <h2 className="mb-1 font-semibold text-gray-900">Jambites&apos; weakest topics</h2>
                <p className="mb-3 text-xs text-gray-500">Lowest accuracy across completed tests (topics with 20+ answers). Good candidates for more questions or tutorials.</p>
                {data.weakTopics.length === 0 ? (
                  <p className="text-sm text-gray-500">Not enough answers yet.</p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {data.weakTopics.map((t) => (
                      <li key={`${t.subject}-${t.topic}`} className="flex items-center justify-between gap-3">
                        <span className="truncate"><b>{t.topic}</b> <span className="text-gray-500">· {t.subject}</span></span>
                        <span className="shrink-0 font-semibold text-rose-600">{t.accuracy}% <span className="font-normal text-gray-400">({t.answered})</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              {[
                { title: 'Most wanted courses of study', items: data.demandCourses },
                { title: 'Most wanted institutions', items: data.demandInstitutions },
              ].map((b) => (
                <section key={b.title} className="rounded-xl border bg-white p-5">
                  <h2 className="mb-3 font-semibold text-gray-900">{b.title} <span className="text-xs font-normal text-gray-400">(from Jambite sign-ups)</span></h2>
                  {b.items.length === 0 ? (
                    <p className="text-sm text-gray-500">No Jambite sign-ups yet.</p>
                  ) : (
                    <ul className="space-y-1.5 text-sm">
                      {b.items.map((i) => (
                        <li key={i.label} className="flex justify-between gap-3"><span className="truncate">{i.label}</span><b>{i.count}</b></li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>

            <section className="mt-6 rounded-xl border bg-white p-5">
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <h2 className="flex items-center gap-2 font-semibold text-gray-900"><Users className="h-5 w-5" /> Jambites ({rows.length})</h2>
                <div className="relative ml-auto">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email, course…" className="rounded-lg border border-gray-300 py-2 pl-8 pr-3 text-sm" />
                </div>
                <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
                  <option value="all">All Jambites</option>
                  <option value="active">Have taken a test</option>
                  <option value="inactive">Never taken a test</option>
                </select>
                <button onClick={exportCsv} className="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">
                  <Download className="h-4 w-4" /> CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-gray-500">
                    <tr><th className="pb-2">Student</th><th>Wants to study</th><th>Where</th><th>Tests</th><th>Avg</th><th>Best</th><th>Last active</th></tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 200).map((r) => (
                      <tr key={r.id} className="border-t align-top">
                        <td className="py-2 pr-3"><div className="font-medium text-gray-900">{r.name}</div><div className="text-xs text-gray-400">{r.email}</div></td>
                        <td className="pr-3">{r.courses.join(' / ') || '—'}</td>
                        <td className="pr-3">{r.institutions.join(' / ') || '—'}</td>
                        <td>{r.sessionsCompleted}</td>
                        <td>{r.sessionsCompleted ? `${r.avgScore}%` : '—'}</td>
                        <td>{r.sessionsCompleted ? `${r.bestScore}%` : '—'}</td>
                        <td className="whitespace-nowrap">{r.lastActive ? r.lastActive.slice(0, 10) : '—'}</td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr><td colSpan={7} className="py-8 text-center text-gray-500">No Jambites match.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {rows.length > 200 && <p className="mt-3 text-xs text-gray-500">Showing the first 200 of {rows.length}. Use search, or export the CSV for the full list.</p>}
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
