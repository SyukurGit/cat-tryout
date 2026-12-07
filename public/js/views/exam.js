import { api } from '../api.js';
import {
  escapeHtml,
  formatClock,
  sanitizeSvg,
  showConfirmModal,
  showToast,
} from '../utils.js';

export async function renderExam(container, { attemptId, navigate }) {
  const payload = await api.getAttempt(attemptId);
  const { attempt, questions } = payload;

  if (attempt.status !== 'in_progress') {
    if (attempt.status === 'abandoned') {
      navigate('#/');
    } else {
      navigate(`#/result/${attempt.id}`);
    }
    return () => {};
  }

  let fontScale = 1.0;
  try {
    const boot = await api.getBootstrap();
    fontScale = Number(boot.settings?.font_scale) || 1.0;
  } catch {
    fontScale = 1.0;
  }

  const questionMap = new Map(questions.map((q) => [q.question_no, q]));
  let activeQuestionNo = attempt.current_question_no || questions[0].question_no;
  let draftSelectedKey = questionMap.get(activeQuestionNo)?.selected_key || null;
  let questionEnteredAt = Date.now();
  let isBusy = false;
  let finishLock = false;
  let serverOffsetMs = attempt.server_now - Date.now();
  let timerInterval = null;
  let disposed = false;

  const beforeUnloadHandler = (e) => {
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', beforeUnloadHandler);

  function flushElapsedSec() {
    const now = Date.now();
    const sec = Math.max(0, Math.round((now - questionEnteredAt) / 1000));
    questionEnteredAt = now;
    return sec;
  }

  function getRemainingSec() {
    return Math.max(0, Math.ceil((attempt.deadline_at - (Date.now() + serverOffsetMs)) / 1000));
  }

  function getCounts() {
    let answered = 0;
    for (const q of questions) {
      if (q.saved) answered += 1;
    }
    return {
      total: questions.length,
      answered,
      unanswered: questions.length - answered,
    };
  }

  function getSubtestLabel(code) {
    if (code === 'TWK') return 'TWK — Tes Wawasan Kebangsaan';
    if (code === 'TIU') return 'TIU — Tes Intelegensi Umum';
    return 'TKP — Tes Karakteristik Pribadi';
  }

  function getNextQuestionNo(currentNo) {
    const idx = questions.findIndex((q) => q.question_no === currentNo);
    if (idx >= 0 && idx + 1 < questions.length) {
      return questions[idx + 1].question_no;
    }
    return currentNo;
  }

  function getPrevQuestionNo(currentNo) {
    const idx = questions.findIndex((q) => q.question_no === currentNo);
    if (idx > 0) {
      return questions[idx - 1].question_no;
    }
    return currentNo;
  }

  function renderFullLayout() {
    const counts = getCounts();
    const q = questionMap.get(activeQuestionNo);
    const hasUnsavedDraft =
      attempt.strict_bkn && draftSelectedKey !== null && draftSelectedKey !== q.selected_key;

    const groups = [];
    if (attempt.mode === 'full') {
      groups.push({ label: 'TWK (1–30)', items: questions.filter((x) => x.subtest === 'TWK') });
      groups.push({ label: 'TIU (31–65)', items: questions.filter((x) => x.subtest === 'TIU') });
      groups.push({ label: 'TKP (66–110)', items: questions.filter((x) => x.subtest === 'TKP') });
    } else {
      groups.push({ label: `${q.subtest} (${questions[0].question_no}–${questions[questions.length - 1].question_no})`, items: questions });
    }

    const remain = getRemainingSec();
    const timerClass =
      remain <= 300 ? 'timer-critical' : remain <= 600 ? 'timer-warning' : '';

    const isFirst = activeQuestionNo === questions[0].question_no;
    const isLast = activeQuestionNo === questions[questions.length - 1].question_no;

    container.innerHTML = `
      <div class="exam-shell" style="--question-font-scale:${fontScale};">
        <header class="cat-topbar">
          <div class="cat-topbar-inner">
            <div class="brand-group">
              <div class="brand-emblem">CAT</div>
              <div>
                <h1 class="brand-title">Simulasi CAT BKN &mdash; ${escapeHtml(attempt.package_title)}</h1>
                <p class="brand-sub">
                  ${escapeHtml(attempt.bank_name || 'SKD CPNS')} &bull;
                  ${attempt.strict_bkn ? 'Strict Mode CAT BKN Aktif' : 'Auto-Simpan Aktif'}
                </p>
              </div>
            </div>

            <div class="exam-header-tools">
              <div class="participant-pill">
                <span class="p-name">${escapeHtml(attempt.participant_name)}</span>
                <span class="p-num">No. ${escapeHtml(attempt.participant_number)}</span>
              </div>
              <button type="button" class="btn-header-tool" id="btn-font-dec" title="Perkecil Teks Soal">A-</button>
              <button type="button" class="btn-header-tool" id="btn-font-inc" title="Perbesar Teks Soal">A+</button>
              <button type="button" class="btn-header-tool" id="btn-fullscreen" title="Layar Penuh">Layar Penuh</button>
              <button type="button" class="btn btn-danger" id="btn-finish-exam">Selesai Ujian</button>
            </div>
          </div>
        </header>

        <section class="exam-metrics-strip">
          <div class="exam-metrics-inner">
            <div class="metric-tile metric-timer ${timerClass}" id="metric-timer-box">
              <span class="metric-label">Batas Waktu</span>
              <span class="metric-value" id="exam-clock">${formatClock(remain)}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Jumlah Soal</span>
              <span class="metric-value">${counts.total}</span>
            </div>
            <div class="metric-tile metric-answered">
              <span class="metric-label">Soal Dijawab</span>
              <span class="metric-value" id="metric-answered-val">${counts.answered}</span>
            </div>
            <div class="metric-tile metric-unanswered">
              <span class="metric-label">Belum Dijawab</span>
              <span class="metric-value" id="metric-unanswered-val">${counts.unanswered}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Subtes Aktif</span>
              <span class="metric-value">${escapeHtml(q.subtest)}</span>
            </div>
          </div>
        </section>

        <main class="exam-workspace">
          <section class="question-card" id="question-card">
            <div class="question-card-head">
              <div class="question-type-row">
                <span class="question-no-label">Soal No. ${q.question_no}</span>
                <span class="question-subtest-pill">${escapeHtml(getSubtestLabel(q.subtest))}</span>
              </div>
              <div>
                ${
                  q.saved
                    ? `<span class="badge badge-green">Sudah Dijawab (${escapeHtml(q.selected_key)})</span>`
                    : `<span class="badge badge-red">Belum Dijawab</span>`
                }
              </div>
            </div>

            <div class="question-card-body">
              <p class="question-stem">${escapeHtml(q.stem)}</p>

              ${
                q.media_svg
                  ? `<div class="question-svg-wrap">${sanitizeSvg(q.media_svg)}</div>`
                  : ''
              }

              ${
                hasUnsavedDraft
                  ? `<div class="unsaved-notice">
                      Pilihan <strong>${escapeHtml(draftSelectedKey)}</strong> belum tersimpan ke sistem. Klik <strong>Simpan dan Lanjutkan</strong> agar kotak nomor berubah hijau.
                    </div>`
                  : ''
              }

              <div class="options-list" role="radiogroup" aria-label="Pilihan Jawaban Soal ${q.question_no}">
                ${q.options
                  .map((opt) => {
                    const isSelected = draftSelectedKey === opt.key;
                    const optSvg = opt.svg ? sanitizeSvg(opt.svg) : '';
                    return `
                      <label class="option-item ${isSelected ? 'is-selected' : ''}" data-opt-key="${opt.key}">
                        <input
                          type="radio"
                          name="cat-option"
                          value="${opt.key}"
                          ${isSelected ? 'checked' : ''}
                        />
                        <span class="option-key">${opt.key}.</span>
                        <div class="option-content">
                          <div>${escapeHtml(opt.text)}</div>
                          ${optSvg ? `<div class="option-svg-box">${optSvg}</div>` : ''}
                        </div>
                      </label>
                    `;
                  })
                  .join('')}
              </div>
            </div>

            <div class="question-card-footer">
              <div class="footer-left-actions">
                <button
                  type="button"
                  class="btn btn-success btn-lg"
                  id="btn-save-next"
                  ${isBusy ? 'disabled' : ''}
                >
                  Simpan dan Lanjutkan
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-lg"
                  id="btn-skip-next"
                  ${isBusy ? 'disabled' : ''}
                >
                  Lewatkan Soal ini
                </button>
              </div>
              <div class="footer-right-actions">
                <button
                  type="button"
                  class="btn btn-outline"
                  id="btn-prev-soal"
                  ${isFirst || isBusy ? 'disabled' : ''}
                >
                  &larr; Sebelumnya
                </button>
                ${
                  isLast
                    ? `<button type="button" class="btn btn-danger" id="btn-finish-bottom">Selesai Ujian</button>`
                    : ''
                }
              </div>
            </div>
          </section>

          <aside class="nav-panel" aria-label="Panel Navigasi Nomor Soal">
            <h2 class="nav-panel-title">
              <span>Navigasi Nomor Soal</span>
              <span style="font-size:11.5px; color:var(--text-muted);">${counts.answered}/${counts.total}</span>
            </h2>

            <div class="nav-legend">
              <span class="legend-dot"><span class="dot-swatch dot-answered"></span> Dijawab (${counts.answered})</span>
              <span class="legend-dot"><span class="dot-swatch dot-unanswered"></span> Belum (${counts.unanswered})</span>
              <span class="legend-dot"><span class="dot-swatch dot-current"></span> Aktif</span>
            </div>

            ${
              attempt.mode === 'full'
                ? `
                  <div class="subtest-jump-bar">
                    <button type="button" class="subtest-jump-btn" data-jump-no="1">TWK 1–30</button>
                    <button type="button" class="subtest-jump-btn" data-jump-no="31">TIU 31–65</button>
                    <button type="button" class="subtest-jump-btn" data-jump-no="66">TKP 66–110</button>
                  </div>
                `
                : ''
            }

            <div class="nav-grid-scroll">
              ${groups
                .map(
                  (grp) => `
                    <div class="grid-group">
                      <div class="grid-group-label">${escapeHtml(grp.label)}</div>
                      <div class="question-grid">
                        ${grp.items
                          .map((item) => {
                            const statusCls = item.saved ? 'is-answered' : 'is-unanswered';
                            const currentCls = item.question_no === activeQuestionNo ? 'is-current' : '';
                            return `
                              <button
                                type="button"
                                class="q-tile ${statusCls} ${currentCls}"
                                data-tile-no="${item.question_no}"
                                title="Soal No. ${item.question_no} (${item.saved ? `Dijawab ${item.selected_key}` : 'Belum Dijawab'})"
                              >
                                ${item.question_no}
                              </button>
                            `;
                          })
                          .join('')}
                      </div>
                    </div>
                  `
                )
                .join('')}
            </div>
          </aside>
        </main>
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    // Font size controls
    container.querySelector('#btn-font-dec')?.addEventListener('click', async () => {
      fontScale = Math.max(0.85, Math.round((fontScale - 0.1) * 100) / 100);
      container.querySelector('.exam-shell')?.style.setProperty('--question-font-scale', String(fontScale));
      api.updateSettings({ font_scale: fontScale }).catch(() => {});
    });

    container.querySelector('#btn-font-inc')?.addEventListener('click', async () => {
      fontScale = Math.min(1.35, Math.round((fontScale + 0.1) * 100) / 100);
      container.querySelector('.exam-shell')?.style.setProperty('--question-font-scale', String(fontScale));
      api.updateSettings({ font_scale: fontScale }).catch(() => {});
    });

    container.querySelector('#btn-fullscreen')?.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else {
          await document.exitFullscreen();
        }
      } catch {
        showToast('Browser menolak mode layar penuh.', 'warning');
      }
    });

    // Option clicks
    container.querySelectorAll('input[name="cat-option"]').forEach((radio) => {
      radio.addEventListener('change', async (e) => {
        const picked = e.target.value;
        draftSelectedKey = picked;

        if (!attempt.strict_bkn) {
          await commitAnswer({ advance: false });
          return;
        }
        renderFullLayout();
      });
    });

    // Simpan dan Lanjutkan
    container.querySelector('#btn-save-next')?.addEventListener('click', async () => {
      if (!draftSelectedKey) {
        showToast('Pilih salah satu opsi A–E terlebih dahulu, atau klik "Lewatkan Soal ini".', 'warning');
        return;
      }
      await commitAnswer({ advance: true });
    });

    // Lewatkan Soal ini (membuang pilihan draft yang belum disimpan!)
    container.querySelector('#btn-skip-next')?.addEventListener('click', async () => {
      const targetNo = getNextQuestionNo(activeQuestionNo);
      await jumpToQuestion(targetNo, true);
    });

    // Sebelumnya
    container.querySelector('#btn-prev-soal')?.addEventListener('click', async () => {
      const targetNo = getPrevQuestionNo(activeQuestionNo);
      await jumpToQuestion(targetNo, false);
    });

    // Grid tiles & Subtest jumps
    container.querySelectorAll('[data-tile-no]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const no = Number(btn.getAttribute('data-tile-no'));
        if (no !== activeQuestionNo) {
          await jumpToQuestion(no, false);
        }
      });
    });

    container.querySelectorAll('[data-jump-no]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const no = Number(btn.getAttribute('data-jump-no'));
        if (no !== activeQuestionNo) {
          await jumpToQuestion(no, false);
        }
      });
    });

    // Selesai Ujian buttons
    container.querySelector('#btn-finish-exam')?.addEventListener('click', handleManualFinish);
    container.querySelector('#btn-finish-bottom')?.addEventListener('click', handleManualFinish);
  }

  async function commitAnswer({ advance }) {
    if (isBusy || finishLock) return;
    isBusy = true;

    const q = questionMap.get(activeQuestionNo);
    const isLastQuestion = activeQuestionNo === questions[questions.length - 1].question_no;
    const nextNo = advance ? getNextQuestionNo(activeQuestionNo) : activeQuestionNo;
    const deltaSec = flushElapsedSec();

    try {
      const res = await api.saveAnswer(attempt.id, {
        question_no: activeQuestionNo,
        selected_key: draftSelectedKey,
        next_question_no: nextNo,
        delta_sec: deltaSec,
      });
      if (res.server_now) serverOffsetMs = res.server_now - Date.now();

      q.selected_key = res.selected_key;
      q.saved = true;
      q.saved_at = res.saved_at;

      if (advance && isLastQuestion) {
        showToast('Jawaban soal terakhir tersimpan. Periksa kotak merah atau klik "Selesai Ujian".', 'success');
      }

      activeQuestionNo = res.current_question_no;
      draftSelectedKey = questionMap.get(activeQuestionNo)?.selected_key || null;
      renderFullLayout();
    } catch (err) {
      if (err.code === 'ATTEMPT_CLOSED') {
        await handleClosedRedirect(err.data?.reason);
        return;
      }
      showToast(err.message || 'Gagal menyimpan jawaban.', 'error');
    } finally {
      isBusy = false;
    }
  }

  async function jumpToQuestion(targetNo, isSkipButton) {
    if (isBusy || finishLock) return;
    if (targetNo === activeQuestionNo) {
      if (isSkipButton) {
        showToast('Ini adalah nomor soal terakhir. Gunakan panel navigasi untuk meninjau nomor lain.', 'info');
      }
      return;
    }

    isBusy = true;
    const deltaSec = flushElapsedSec();
    try {
      const res = await api.navigateAttempt(attempt.id, {
        from_question_no: activeQuestionNo,
        to_question_no: targetNo,
        delta_sec: deltaSec,
      });
      if (res.server_now) serverOffsetMs = res.server_now - Date.now();

      activeQuestionNo = res.current_question_no;
      draftSelectedKey = questionMap.get(activeQuestionNo)?.selected_key || null;
      renderFullLayout();
    } catch (err) {
      if (err.code === 'ATTEMPT_CLOSED') {
        await handleClosedRedirect(err.data?.reason);
        return;
      }
      showToast(err.message || 'Gagal berpindah soal.', 'error');
    } finally {
      isBusy = false;
    }
  }

  async function handleManualFinish() {
    if (finishLock) return;
    const counts = getCounts();
    const warningHtml =
      counts.unanswered > 0
        ? `<div style="background:var(--red-soft); border:1px solid #FCA5A5; border-radius:6px; padding:10px 12px; color:#991B1B; font-size:13px;">
            Masih ada <strong>${counts.unanswered} soal berwarna MERAH (belum dijawab)</strong> dari ${counts.total} soal. Soal yang belum disimpan bernilai 0.
           </div>`
        : `<div style="background:var(--green-soft); border:1px solid #BBF7D0; border-radius:6px; padding:10px 12px; color:#166534; font-size:13px;">
            Seluruh <strong>${counts.total} soal</strong> sudah tersimpan (hijau). Siap mengakhiri ujian dan melihat hasil nilai.
           </div>`;

    const confirmed = await showConfirmModal({
      title: 'Konfirmasi Selesai Ujian',
      message: 'Setelah diakhiri, jawaban tidak dapat diubah lagi dan nilai SKD langsung dihitung.',
      detailsHtml: warningHtml,
      confirmLabel: 'Ya, Selesai Ujian Sekarang',
      cancelLabel: 'Kembali Mengerjakan',
      danger: counts.unanswered > 0,
    });

    if (!confirmed) return;
    await finalizeSession('completed');
  }

  async function finalizeSession(reason) {
    if (finishLock || disposed) return;
    finishLock = true;
    const deltaSec = flushElapsedSec();

    try {
      await api.finishAttempt(attempt.id, {
        reason,
        active_question_no: activeQuestionNo,
        delta_sec: deltaSec,
      });
      window.removeEventListener('beforeunload', beforeUnloadHandler);
      if (timerInterval) clearInterval(timerInterval);
      navigate(`#/result/${attempt.id}`);
    } catch (err) {
      finishLock = false;
      showToast(err.message || 'Gagal menyelesaikan ujian.', 'error');
    }
  }

  async function handleClosedRedirect(reason) {
    window.removeEventListener('beforeunload', beforeUnloadHandler);
    if (timerInterval) clearInterval(timerInterval);
    showToast(
      reason === 'timeout'
        ? 'Waktu ujian habis. Sesi otomatis diselesaikan.'
        : 'Sesi ujian telah berakhir.',
      'warning'
    );
    navigate(`#/result/${attempt.id}`);
  }

  function tickCountdown() {
    if (disposed || finishLock) return;
    const remain = getRemainingSec();
    const clockEl = container.querySelector('#exam-clock');
    const timerBox = container.querySelector('#metric-timer-box');

    if (clockEl) clockEl.textContent = formatClock(remain);
    if (timerBox) {
      timerBox.classList.toggle('timer-critical', remain <= 300);
      timerBox.classList.toggle('timer-warning', remain > 300 && remain <= 600);
    }

    if (remain <= 0) {
      showToast('Waktu 00:00:00 tercapai. Mengirim jawaban otomatis...', 'warning');
      finalizeSession('timeout');
    }
  }

  renderFullLayout();
  timerInterval = setInterval(tickCountdown, 250);

  return () => {
    disposed = true;
    if (timerInterval) clearInterval(timerInterval);
    window.removeEventListener('beforeunload', beforeUnloadHandler);
  };
}
