'use client'

import { useState, useEffect, useCallback } from 'react'
import { Download, RefreshCw, AlertCircle, Users, Trophy } from 'lucide-react'
import { toast } from 'sonner'
import {
  getLeaderboard,
  getLeaderboardSubjects,
  exportLeaderboardData,
  type LeaderboardEntry,
  type LeaderboardStats,
  type LeaderboardSubject,
} from '@/lib/actions/cbt-leaderboard.actions'
import { LeaderboardTable } from '@/components/cbt/LeaderboardTable'

const PERIODS = [
  { label: 'All Time', value: 'all' },
  { label: 'Last 7 Days', value: '7d' },
  { label: 'Last 30 Days', value: '30d' },
  { label: 'Last 3 Months', value: '90d' },
] as const
type PeriodValue = (typeof PERIODS)[number]['value']

const dateFrom = (p: PeriodValue) =>
  p === 'all' ? undefined : new Date(Date.now() - (p === '7d' ? 7 : p === '30d' ? 30 : 90) * 86_400_000).toISOString()

export default function AdminLeaderboardPage() {
  const [subjects, setSubjects] = useState<LeaderboardSubject[]>([])
  const [overall, setOverall] = useState(0)
  const [subject, setSubject] = useState('all')
  const [period, setPeriod] = useState<PeriodValue>('all')
  const [entries, setEntries] = useState<LeaderboardEntry[]>([])
  const [stats, setStats] = useState<LeaderboardStats | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getLeaderboardSubjects().then((res) => {
      if (res.success && res.data) {
        setSubjects(res.data.subjects)
        setOverall(res.data.overallParticipants)
      }
    })
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const res = await getLeaderboard({ courseId: subject, limit: 200, dateFrom: dateFrom(period) })
    if (res.success && res.data) {
      setEntries(res.data.leaderboard)
      setStats(res.data.stats)
      setPage(1)
    } else {
      setError(res.error || 'Failed to load leaderboard')
    }
    setLoading(false)
  }, [subject, period])

  useEffect(() => {
    load()
  }, [load])

  async function exportCsv() {
    setExporting(true)
    const res = await exportLeaderboardData(subject, 200)
    setExporting(false)
    if (!res.success || !res.data) return toast.error(res.error || 'Failed to export')
    const blob = new Blob([res.data.csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `leaderboard-${subject}-${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Leaderboard exported')
  }

  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-3xl font-bold text-gray-900">
              <Trophy className="h-8 w-8 text-yellow-500" /> CBT Leaderboard
            </h1>
            <p className="text-gray-600">Live ranking of every student who has completed timed practice tests — free or paid, Jambites included.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={load} disabled={loading} className="flex items-center gap-2 rounded-lg border bg-white px-4 py-2 font-medium hover:bg-gray-50 disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button onClick={exportCsv} disabled={exporting} className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              <Download className="h-4 w-4" /> {exporting ? 'Exporting…' : 'Export top 200 (CSV)'}
            </button>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border bg-white p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm font-medium text-gray-700">Subject</label>
            <select value={subject} onChange={(e) => setSubject(e.target.value)} className="rounded-lg border border-gray-300 px-3 py-2 font-medium">
              <option value="all">All subjects ({overall} students)</option>
              {subjects.map((s) => (
                <option key={s.courseId} value={s.courseId}>
                  {s.title} ({s.participantCount})
                </option>
              ))}
            </select>
            <div className="ml-auto flex flex-wrap gap-2">
              {PERIODS.map((p) => (
                <button
                  key={p.value}
                  onClick={() => setPeriod(p.value)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium ${period === p.value ? 'bg-blue-600 text-white' : 'border border-gray-300 bg-white text-gray-600 hover:border-blue-400'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
            <AlertCircle className="h-5 w-5" /> {error}
          </div>
        )}

        {stats && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <div className="rounded-xl border bg-white p-4">
              <p className="flex items-center gap-1 text-sm text-gray-500"><Users className="h-4 w-4" /> Ranked students</p>
              <p className="text-3xl font-bold text-gray-900">{stats.totalParticipants}</p>
            </div>
            <div className="rounded-xl border bg-white p-4">
              <p className="text-sm text-gray-500">Top performance score</p>
              <p className="text-3xl font-bold text-yellow-600">{Math.round(stats.topScore)}</p>
            </div>
            <div className="rounded-xl border bg-white p-4">
              <p className="text-sm text-gray-500">Average performance score</p>
              <p className="text-3xl font-bold text-gray-900">{Math.round(stats.averageScore)}</p>
            </div>
          </div>
        )}

        <LeaderboardTable entries={entries} loading={loading} pageSize={50} currentPage={page} onPageChange={setPage} showStats={false} />
        <p className="text-xs text-gray-500">
          Ranking = average score on timed (exam mode) tests of 10+ questions, with a small boost for taking more tests (up to 10). Students see shortened names; the CSV export has full names, email and student type.
        </p>
      </div>
    </div>
  )
}
