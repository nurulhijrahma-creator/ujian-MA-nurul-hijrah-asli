import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCheck,
  Download,
  MessageSquareReply,
  MessageSquareText,
  Search,
  Send,
  Star,
  Trash2,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import { downloadTextFile, toCsvString } from '../../utils/csvAndExport';
import {
  FEEDBACK_CATEGORIES,
  formatRecipientLabel,
  isFeedbackUnreadForRole,
  summarizeFeedbackStats,
} from '../../utils/studentFeedback';
import {
  filterFeedbacksForUser,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from '../../utils/teacherScope';
import { paginateItems } from '../../utils/syncOptimization';
import type { StudentFeedback, UserAccount } from '../../types';
import { PaginationBar } from '../common/PaginationBar';
import { StatusBadge } from '../common/StatusBadge';

interface StudentFeedbackViewProps {
  currentUser: UserAccount;
}

export const StudentFeedbackView: React.FC<StudentFeedbackViewProps> = ({ currentUser }) => {
  const {
    feedbacks,
    schedules,
    subjects,
    markFeedbackRead,
    replyToFeedback,
    deleteFeedback,
  } = useCbtStore();

  const isGuru = currentUser.role === 'guru';
  const scopedSubjects = useMemo(
    () => getTeacherSubjects(currentUser, subjects),
    [currentUser, subjects]
  );
  const scopedFeedbacks = useMemo(
    () => filterFeedbacksForUser(feedbacks, schedules, currentUser, subjects),
    [currentUser, feedbacks, schedules, subjects]
  );
  const stats = useMemo(
    () => summarizeFeedbackStats(scopedFeedbacks, currentUser.role),
    [currentUser.role, scopedFeedbacks]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMapel, setFilterMapel] = useState('');
  const [filterKategori, setFilterKategori] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'unread' | 'read' | 'replied'>('all');
  const [page, setPage] = useState(1);
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);
  const [sendingReply, setSendingReply] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const filteredFeedbacks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedFeedbacks.filter((fb) => {
      if (filterMapel && fb.mapelNama !== filterMapel) return false;
      if (filterKategori && fb.kategori !== filterKategori) return false;
      const unread = isFeedbackUnreadForRole(fb, currentUser.role);
      if (filterStatus === 'unread' && !unread) return false;
      if (filterStatus === 'read' && unread) return false;
      if (filterStatus === 'replied' && !fb.balasan?.trim()) return false;
      if (q) {
        const hay = `${fb.namaSiswa} ${fb.noPeserta} ${fb.kelasNama} ${fb.mapelNama} ${fb.scheduleJudul} ${fb.pesan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [currentUser.role, filterKategori, filterMapel, filterStatus, scopedFeedbacks, searchQuery]);

  const paginatedFeedbacks = useMemo(
    () => paginateItems(filteredFeedbacks, page, 15),
    [filteredFeedbacks, page]
  );

  useEffect(() => {
    setPage(1);
  }, [filterKategori, filterMapel, filterStatus, searchQuery]);

  const openReplyBox = (fb: StudentFeedback) => {
    setReplyTargetId(fb.id);
    setReplyDraft(fb.balasan ?? '');
    setReplyError(null);
  };

  const handleSendReply = async (e: React.FormEvent, fb: StudentFeedback) => {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed) {
      setReplyError('Tanggapan wajib diisi sebelum dikirim.');
      return;
    }
    setSendingReply(true);
    setReplyError(null);
    try {
      await replyToFeedback(fb.id, trimmed, currentUser);
      setReplyTargetId(null);
      setReplyDraft('');
      setActionBanner(
        `Tanggapan untuk masukan ${fb.namaSiswa} berhasil dikirim dan disinkronkan secara real-time.`
      );
    } finally {
      setSendingReply(false);
    }
  };

  const handleExportCsv = () => {
    const csv = toCsvString(
      [
        'Waktu',
        'No Peserta',
        'Nama Siswa',
        'Kelas',
        'Mata Pelajaran',
        'Ujian',
        'Rating',
        'Kategori',
        'Tujuan',
        'Masukan',
        'Tanggapan',
      ],
      filteredFeedbacks.map((fb) => [
        new Date(fb.updatedAt).toLocaleString('id-ID'),
        fb.noPeserta,
        fb.namaSiswa,
        fb.kelasNama,
        fb.mapelNama,
        fb.scheduleJudul,
        fb.rating,
        fb.kategori,
        formatRecipientLabel(fb.tujuan),
        fb.pesan,
        fb.balasan ?? '-',
      ])
    );
    downloadTextFile('masukan-siswa-cbt-nurul-hijrah.csv', csv);
  };

  return (
    <div className="space-y-6">
      {isGuru && (
        <div
          data-testid="guru-scope-banner-feedback"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm text-emerald-950"
        >
          Masukan siswa terfilter khusus untuk mata pelajaran ampuan Anda:{' '}
          <strong>{getTeacherSubjectLabel(currentUser, subjects)}</strong>
        </div>
      )}

      {/* Summary KPI Cards */}
      <section aria-label="Ringkasan masukan siswa" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Total Masukan</p>
          <p
            data-testid="feedback-kpi-total"
            className="mt-2 text-2xl font-extrabold text-slate-900 tabular-nums"
          >
            {stats.total}
          </p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Rata-Rata Rating</p>
          <p
            data-testid="feedback-kpi-rating"
            className="mt-2 text-2xl font-extrabold text-amber-600 tabular-nums flex items-baseline gap-1"
          >
            <span>{stats.avgRating}</span>
            <span className="text-xs font-semibold text-slate-400">/ 5</span>
          </p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Belum Dibaca</p>
          <p
            data-testid="feedback-kpi-unread"
            className="mt-2 text-2xl font-extrabold text-rose-700 tabular-nums"
          >
            {stats.unreadCount}
          </p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Sudah Ditanggapi</p>
          <p
            data-testid="feedback-kpi-replied"
            className="mt-2 text-2xl font-extrabold text-emerald-700 tabular-nums"
          >
            {stats.repliedCount}
          </p>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Cari masukan siswa"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama siswa atau isi masukan..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs sm:text-sm focus:border-[#047857] focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter Mata Pelajaran Masukan"
              value={filterMapel}
              onChange={(e) => setFilterMapel(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{isGuru ? 'Semua Mapel Ampuan' : 'Semua Mapel'}</option>
              {Array.from(new Set(scopedSubjects.map((s) => s.nama))).map((nama) => (
                <option key={nama} value={nama}>
                  {nama}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Kategori Masukan"
              value={filterKategori}
              onChange={(e) => setFilterKategori(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">Semua Topik</option>
              {FEEDBACK_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Status Masukan"
              value={filterStatus}
              onChange={(e) =>
                setFilterStatus(e.target.value as 'all' | 'unread' | 'read' | 'replied')
              }
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
            >
              <option value="all">Semua Status</option>
              <option value="unread">Belum Dibaca</option>
              <option value="read">Sudah Dibaca</option>
              <option value="replied">Sudah Ditanggapi</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredFeedbacks.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>

        {actionBanner && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900">
            {actionBanner}
          </div>
        )}

        {/* Feedback Cards */}
        {filteredFeedbacks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-2">
            <MessageSquareText className="h-8 w-8 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-700">
              Belum ada masukan atau pendapat siswa
            </p>
            <p className="text-xs text-slate-500">
              Masukan yang dikirim siswa setelah menyelesaikan ujian akan muncul otomatis di sini.
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-3.5">
              {paginatedFeedbacks.items.map((fb) => {
                const unread = isFeedbackUnreadForRole(fb, currentUser.role);
                const isReplying = replyTargetId === fb.id;
              return (
                <article
                  key={fb.id}
                  data-testid={`feedback-item-${fb.id}`}
                  className={`rounded-xl border p-4 sm:p-5 space-y-3 transition-colors ${
                    unread
                      ? 'border-emerald-300 bg-emerald-50/35'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm sm:text-base font-bold text-slate-900">
                          {fb.namaSiswa}
                        </h3>
                        <span className="font-mono text-xs text-slate-500">{fb.noPeserta}</span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {fb.kelasNama}
                        </span>
                        {unread ? (
                          <StatusBadge tone="yellow" label="Baru / Belum Dibaca" />
                        ) : (
                          <StatusBadge tone="green" label="Sudah Dibaca" />
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {fb.mapelNama} · {fb.scheduleJudul} ·{' '}
                        {new Date(fb.updatedAt).toLocaleString('id-ID', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        className="inline-flex items-center gap-0.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1"
                        aria-label={`Rating ${fb.rating} dari 5`}
                      >
                        {[1, 2, 3, 4, 5].map((star) => (
                          <Star
                            key={star}
                            className={`h-3.5 w-3.5 ${
                              star <= fb.rating
                                ? 'fill-amber-400 text-amber-500'
                                : 'text-slate-300'
                            }`}
                            aria-hidden="true"
                          />
                        ))}
                        <span className="ml-1 text-xs font-bold text-amber-900 tabular-nums">
                          {fb.rating}/5
                        </span>
                      </div>
                      <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                        {fb.kategori}
                      </span>
                      <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-900">
                        {formatRecipientLabel(fb.tujuan)}
                      </span>
                    </div>
                  </div>

                  <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap bg-slate-50/70 rounded-lg border border-slate-100 p-3.5">
                    {fb.pesan}
                  </p>

                  {fb.balasan && !isReplying && (
                    <div
                      data-testid={`feedback-admin-reply-${fb.id}`}
                      className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-1"
                    >
                      <p className="text-xs font-bold text-emerald-900">
                        Tanggapan {fb.dibalasOleh ?? 'Guru/Admin'}
                        {fb.dibalasAt && (
                          <span className="font-normal text-emerald-700 ml-1.5">
                            ·{' '}
                            {new Date(fb.dibalasAt).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </p>
                      <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap">
                        {fb.balasan}
                      </p>
                    </div>
                  )}

                  {isReplying && (
                    <form
                      onSubmit={(e) => void handleSendReply(e, fb)}
                      className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2.5"
                    >
                      <label
                        htmlFor={`reply-input-${fb.id}`}
                        className="block text-xs font-semibold text-slate-800"
                      >
                        Tulis Tanggapan untuk {fb.namaSiswa}
                      </label>
                      <textarea
                        id={`reply-input-${fb.id}`}
                        data-testid={`reply-input-${fb.id}`}
                        rows={2}
                        value={replyDraft}
                        onChange={(e) => {
                          setReplyDraft(e.target.value);
                          if (replyError) setReplyError(null);
                        }}
                        placeholder="Tulis balasan atau tindak lanjut untuk siswa..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#047857] focus:outline-none"
                      />
                      {replyError && (
                        <div
                          role="alert"
                          className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-800"
                        >
                          {replyError}
                        </div>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTargetId(null);
                            setReplyError(null);
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          data-testid={`submit-reply-feedback-${fb.id}`}
                          disabled={sendingReply}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46] disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{sendingReply ? 'Mengirim...' : 'Kirim Tanggapan'}</span>
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {unread && (
                      <button
                        type="button"
                        data-testid={`mark-read-feedback-${fb.id}`}
                        onClick={() => void markFeedbackRead(fb.id, currentUser.role)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                      >
                        <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tandai Dibaca</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid={`toggle-reply-feedback-${fb.id}`}
                      onClick={() => openReplyBox(fb)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <MessageSquareReply className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>{fb.balasan ? 'Ubah Tanggapan' : 'Tanggapi'}</span>
                    </button>

                    {!isGuru &&
                      (confirmDeleteId === fb.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void deleteFeedback(fb.id);
                              setConfirmDeleteId(null);
                            }}
                            className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            Ya, Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(fb.id)}
                          aria-label={`Hapus masukan dari ${fb.namaSiswa}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hapus</span>
                        </button>
                      ))}
                  </div>
                </article>
              );
            })}
            </div>
            <PaginationBar
              page={paginatedFeedbacks.page}
              totalPages={paginatedFeedbacks.totalPages}
              totalItems={paginatedFeedbacks.totalItems}
              startIndex={paginatedFeedbacks.startIndex}
              endIndex={paginatedFeedbacks.endIndex}
              itemLabel="masukan siswa"
              onPageChange={setPage}
              testIdPrefix="feedback-pagination"
            />
          </>
        )}
      </section>
    </div>
  );
};
