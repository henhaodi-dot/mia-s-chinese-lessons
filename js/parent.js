// Parent Corner (家长区): math gate, first-run setup, progress table,
// pause toggle, export/import, and the missing-illustrations list.

import {
  saveProgress,
  seedCharacter,
  todayLocalDateString,
  exportProgressJson,
  importProgressJson,
} from "./progress.js";
import { growthStageFor, isDue, pickTodaysNewCharacters, getCharacterOrder } from "./scheduler.js";
import { restingCharacters, wake } from "./rest.js";
import { loadFocus } from "./data.js";
import { focusOrder, pickTodaysFocus } from "./focus.js";
import { recordParentClip, finishParentClip, playBlob } from "./recorder.js";
import { saveParentClip, getAllParentClips, deleteParentClip, phraseClipId, questionClipId, answerClipId } from "./recordings.js";

const STAGE_NAMES = ["种子", "发芽", "小苗", "花苞", "开花", "金花"];
const STAR_EMOJI = { 1: "⭐", 2: "⭐⭐", 3: "⭐⭐⭐" };

// ---------- math gate ----------

let currentGateAnswer = null;

export function generateGateQuestion({ clearFeedback = true } = {}) {
  const a = 10 + Math.floor(Math.random() * 90);
  const b = 10 + Math.floor(Math.random() * 90);
  currentGateAnswer = a * b;
  document.getElementById("parent-gate-question").textContent = `${a} × ${b} = ?`;
  document.getElementById("parent-gate-input").value = "";
  if (clearFeedback) {
    document.getElementById("parent-gate-feedback").textContent = "";
  }
}

export function checkGateAnswer() {
  const input = document.getElementById("parent-gate-input");
  const feedback = document.getElementById("parent-gate-feedback");
  const submitted = Number(input.value);

  if (submitted === currentGateAnswer) {
    return true;
  }

  generateGateQuestion({ clearFeedback: false });
  feedback.textContent = "不对哦，再试一次。";
  return false;
}

// ---------- CJK character extraction ----------

function extractChineseCharacters(text) {
  return text.match(/[一-鿿]/g) || [];
}

// ---------- main render ----------

export function renderParentContent(progress, charMap, onChange) {
  const container = document.getElementById("parent-content");
  container.innerHTML = `
    <section class="parent-section">
      <h3>重点字（跟着学校走）</h3>
      <p class="parent-hint">每天进认认字，先写 3 个重点字（描一遍，再默写一遍），游戏和说一说里大约一半是重点字。列表在 data/focus.json，新一批排在最前面。重点字模式开启时，原来按顺序学新字的功能暂停。</p>
      <div id="focus-status" class="parent-focus-status">正在读取…</div>
    </section>

    <section class="parent-section">
      <h3>说一说 · 家长录音 🎤</h3>
      <p class="parent-hint">给每个短句录一遍示范：点 🎤 开始，说完点 ⏹ 停止。录好的句子才会出现在说一说里，没录的会自动跳过。录音只存在这台平板上。</p>
      <div id="phrase-recorder" class="parent-phrase-recorder">正在读取…</div>
    </section>

    <section class="parent-section">
      <h3>你来回答 · 家长录音 💬</h3>
      <p class="parent-hint">每个问题录两段：先录"问"（你平时问她的语气），再录"答"（用她自己的真实情况示范一个回答，比如"我叫米亚"）。说说话里会先放问题，等她自己回答，然后才放示范，最后放她自己的声音。只录了"问"也可以用，那就只有问和她的回答。录音只存在这台平板上。</p>
      <div id="question-recorder" class="parent-phrase-recorder">正在读取…</div>
    </section>

    <section class="parent-section">
      <h3>已认识的字</h3>
      <p class="parent-hint">粘贴她已经认识的字（任何格式都可以，空格、逗号或连在一起）。这些字会从"金花"阶段开始，第一周会有很多轻松的复习。</p>
      <textarea id="known-chars-input" class="parent-textarea" rows="3" placeholder="例如：的了是我你他她不在有这那"></textarea>
      <button id="btn-import-known" class="big-button" type="button">导入</button>
      <p id="known-import-result" class="parent-hint"></p>
    </section>

    <section class="parent-section">
      <h3>每天学习设置</h3>
      <label class="parent-field">
        每天新字数量：
        <select id="daily-new-count">
          <option value="0">0（暂停学新字）</option>
          <option value="1">1</option>
          <option value="2">2</option>
          <option value="3">3（默认）</option>
        </select>
      </label>
      <label class="parent-field">
        熊猫的名字：
        <input id="panda-name-input" type="text" maxlength="10" />
      </label>
      <label class="parent-field">
        开始日期：
        <input id="start-date-input" type="date" />
      </label>
      <label class="parent-field parent-checkbox">
        <input id="paused-toggle" type="checkbox" />
        暂停模式（只复习，不学新字，适合忙碌的一周）
      </label>
    </section>

    <section class="parent-section">
      <h3>学习进度</h3>
      <div class="parent-table-wrap">
        <table class="parent-table" id="progress-table"></table>
      </div>
    </section>

    <section class="parent-section">
      <h3>休息中的字 💤</h3>
      <p class="parent-hint">连续答错较多的字会自动休息两周，之后温柔地重新认识。你也可以提前叫醒它。最多同时休息 5 个字。</p>
      <div id="resting-list" class="parent-resting-list"></div>
    </section>

    <section class="parent-section">
      <h3>调整学习顺序</h3>
      <p class="parent-hint">下面是接下来要学的字。把太难的字（比如 家、爱）往后移，她就会晚一点学到。已经学过的字不受影响。</p>
      <div id="reorder-list" class="reorder-list"></div>
    </section>

    <section class="parent-section">
      <h3>最近的学习记录</h3>
      <div id="session-history-list" class="parent-history-list"></div>
    </section>

    <section class="parent-section">
      <h3>备份与恢复</h3>
      <p class="parent-hint">导出的文件可以在另一台设备上导入，作为手动同步的方式。</p>
      <button id="btn-export" class="icon-button parent-action-button" type="button">⬇️ 导出进度</button>
      <label class="icon-button parent-action-button parent-file-label">
        ⬆️ 导入进度
        <input id="btn-import-file" type="file" accept="application/json" class="parent-file-input" />
      </label>
    </section>

    <section class="parent-section">
      <h3>缺少插图的字</h3>
      <p class="parent-hint">下面这些字还没有 /assets/img/{字}.png 插图，目前用 emoji 代替。可以复制这份列表去批量制作插图。</p>
      <textarea id="missing-images-list" class="parent-textarea" rows="3" readonly>正在检查…</textarea>
      <button id="btn-copy-missing" class="icon-button parent-action-button" type="button">📋 复制列表</button>
    </section>

    <section class="parent-section">
      <a href="print.html" class="icon-button parent-action-button" style="display:inline-block; text-decoration:none;">🖨️ 打开打印页面</a>
    </section>
  `;

  fillSettingsFields(progress);
  renderFocusStatus(progress, charMap);
  rerenderClipRecorders();
  renderProgressTable(progress, charMap);
  renderRestingList(progress, charMap, onChange);
  renderReorderList(progress, charMap);
  renderSessionHistory(progress, charMap);
  checkMissingImages(progress, charMap);
  wireEvents(progress, charMap, onChange);
}

function fillSettingsFields(progress) {
  document.getElementById("daily-new-count").value = String(progress.settings.dailyNewCount);
  document.getElementById("panda-name-input").value = progress.pandaName;
  document.getElementById("start-date-input").value = progress.settings.startDate;
  document.getElementById("paused-toggle").checked = progress.settings.paused;
}

function renderProgressTable(progress, charMap) {
  const table = document.getElementById("progress-table");
  const today = todayLocalDateString();
  const rows = Object.entries(progress.characters)
    .filter(([char]) => charMap.has(char)) // a saved char no longer in characters.json can't be described
    .sort((a, b) => charMap.get(a[0]).rank - charMap.get(b[0]).rank);

  const accuracyFor = (state) =>
    state.timesSeen > 0 ? `${Math.round((state.timesCorrect / state.timesSeen) * 100)}%` : "—";

  table.innerHTML = `
    <thead>
      <tr><th>字</th><th>阶段</th><th>正确率</th><th>学习次数</th><th>下次复习</th></tr>
    </thead>
    <tbody>
      ${
        rows.length === 0
          ? `<tr><td colspan="5" class="empty-state-message">还没有学习记录，等她种下第一颗种子后这里会显示进度。</td></tr>`
          : rows
              .map(([char, state]) => {
                const stage = growthStageFor(state, today);
                return `
                  <tr>
                    <td>${char}</td>
                    <td>${STAGE_NAMES[stage]}</td>
                    <td>${accuracyFor(state)}</td>
                    <td>${state.timesSeen}</td>
                    <td>${state.nextDue}${isDue(state, today) ? " ⏰" : ""}</td>
                  </tr>
                `;
              })
              .join("")
      }
    </tbody>
  `;
}

// ---------- resting characters (auto-shelve) ----------

function renderRestingList(progress, charMap, onChange) {
  const container = document.getElementById("resting-list");
  if (!container) return;
  const today = todayLocalDateString();
  const resting = restingCharacters(progress, today);

  if (resting.length === 0) {
    container.innerHTML = `<p class="empty-state-message">现在没有休息中的字。</p>`;
    return;
  }

  container.innerHTML = resting
    .map(
      ({ char, restUntil }) => `
        <div class="resting-row">
          <span class="resting-char">${char}</span>
          <span class="resting-until">睡到 ${restUntil}</span>
          <button type="button" class="icon-button parent-action-button resting-wake" data-char="${char}">叫醒</button>
        </div>
      `
    )
    .join("");

  container.querySelectorAll(".resting-wake").forEach((btn) => {
    btn.addEventListener("click", () => {
      wake(progress, btn.dataset.char, todayLocalDateString());
      saveProgress(progress);
      renderRestingList(progress, charMap, onChange);
      renderProgressTable(progress, charMap);
      onChange?.();
    });
  });
}

// ---------- 重点字 status ----------

async function renderFocusStatus(progress, charMap) {
  const container = document.getElementById("focus-status");
  if (!container) return;
  const order = focusOrder(await loadFocus(), charMap);
  if (order.length === 0) {
    container.innerHTML = `<p class="empty-state-message">现在没有重点字，按原来的顺序每天学新字。</p>`;
    return;
  }
  const today = todayLocalDateString();
  const todays = new Set(pickTodaysFocus(progress, order, today));
  saveProgress(progress); // the day's pick is stored on first use
  const written = progress.focus?.written || {};
  const doneCount = order.filter((c) => written[c]).length;
  container.innerHTML = `
    <p class="parent-hint">已写过 ${doneCount} / ${order.length} 个。🟡 今天要写　✅ 写过（日期）　⚪ 还没轮到</p>
    <div class="focus-chip-list">
      ${order
        .map((char) => {
          const mark = written[char] === today ? "✅" : todays.has(char) ? "🟡" : written[char] ? "✅" : "⚪";
          const when = written[char] ? `<span class="focus-chip-date">${written[char].slice(5)}</span>` : "";
          return `<span class="focus-chip">${mark}<span class="focus-chip-char">${char}</span>${when}</span>`;
        })
        .join("")}
    </div>
  `;
}

// ---------- 家长录音 (phrase and question recordings) ----------
//
// Two lists share one recorder: 说一说 phrase models, and 你来回答 questions
// (each with a question take and a model-answer take). Both are grouped by
// lesson into collapsible sections, newest lesson first.

// The clip currently being recorded, if any. Shared by both lists: there is
// one mic, so while anything is recording every other 🎤 is disabled, and
// both lists are redrawn when a recording starts or ends.
let recordingClipId = null;
// Which lesson sections are expanded, per list. Kept across re-renders
// (every record or delete redraws the list) so the section you're working
// through doesn't snap shut after each line. A list that's absent here
// hasn't been drawn yet: its newest lesson starts open.
const openRecorderLessons = {};

function rerenderClipRecorders() {
  renderPhraseRecorder();
  renderQuestionRecorder();
}

// Groups consecutive items by their "lesson" label, keeping file order.
function byLesson(items, fallbackName) {
  const lessons = [];
  for (const item of items) {
    const name = item.lesson || fallbackName;
    let lesson = lessons[lessons.length - 1];
    if (!lesson || lesson.name !== name) {
      lesson = { name, items: [] };
      lessons.push(lesson);
    }
    lesson.items.push(item);
  }
  return lessons;
}

// Draws one recorder list. `lessons` is [{ name, blocks: [[row, …], …] }];
// a row is { id, text, label?, saveText }: `id` is the parentClips key, `text`
// what's shown, `label` an optional tag in front (问 / 答), and `saveText`
// what's stored with the clip. A row id that appears twice (a phrase shared
// by two rhymes) is one recording and is counted once.
function drawClipRecorder(container, listKey, lessons, clips, totalNoun) {
  const countRecorded = (rows) => {
    const ids = [...new Set(rows.map((row) => row.id))];
    return { done: ids.filter((id) => clips.has(id)).length, total: ids.length };
  };
  const allRows = lessons.flatMap((lesson) => lesson.blocks.flat());
  const rowsById = new Map(allRows.map((row) => [row.id, row]));
  const overall = countRecorded(allRows);
  if (!openRecorderLessons[listKey]) openRecorderLessons[listKey] = new Set([lessons[0].name]);
  const open = openRecorderLessons[listKey];

  const rowHtml = (row) => {
    const has = clips.has(row.id);
    const busy = recordingClipId === row.id;
    const id = encodeURIComponent(row.id);
    return `
      <div class="phrase-row">
        <span class="phrase-status">${has ? "✅" : "⚪"}</span>
        ${row.label ? `<span class="phrase-label">${row.label}</span>` : ""}
        <span class="phrase-text">${row.text}</span>
        <button type="button" class="icon-button phrase-btn" data-act="rec" data-id="${id}"
          ${recordingClipId && !busy ? "disabled" : ""}>${busy ? "⏹ 停止" : "🎤"}</button>
        <button type="button" class="icon-button phrase-btn" data-act="play" data-id="${id}" ${has ? "" : "disabled"}>▶️</button>
        <button type="button" class="icon-button phrase-btn" data-act="del" data-id="${id}" ${has ? "" : "disabled"}>🗑️</button>
      </div>
    `;
  };

  container.innerHTML = `
    <p class="parent-hint">已录 ${overall.done} / ${overall.total} ${totalNoun}</p>
    ${lessons
      .map((lesson) => {
        const count = countRecorded(lesson.blocks.flat());
        return `
          <details class="phrase-lesson" data-lesson="${lesson.name}" ${open.has(lesson.name) ? "open" : ""}>
            <summary class="phrase-lesson-title">${lesson.name}　<span class="phrase-lesson-count">${count.done} / ${count.total}</span></summary>
            ${lesson.blocks.map((rows) => `<div class="phrase-group">${rows.map(rowHtml).join("")}</div>`).join("")}
          </details>
        `;
      })
      .join("")}
  `;

  container.querySelectorAll(".phrase-lesson").forEach((section) => {
    section.addEventListener("toggle", () => {
      if (section.open) open.add(section.dataset.lesson);
      else open.delete(section.dataset.lesson);
    });
  });

  container.querySelectorAll(".phrase-btn").forEach((btn) => {
    const row = rowsById.get(decodeURIComponent(btn.dataset.id));
    btn.addEventListener("click", async () => {
      if (btn.dataset.act === "rec") {
        if (recordingClipId === row.id) {
          finishParentClip(); // the pending recordParentClip below resolves
          return;
        }
        recordingClipId = row.id;
        rerenderClipRecorders();
        const blob = await recordParentClip();
        recordingClipId = null;
        if (blob && blob.size > 0) await saveParentClip({ id: row.id, blob, text: row.saveText, createdAt: Date.now() });
        rerenderClipRecorders();
      } else if (btn.dataset.act === "play") {
        const clip = clips.get(row.id);
        if (clip) playBlob(clip.blob).catch(() => {});
      } else if (btn.dataset.act === "del") {
        if (!confirm(`删除「${row.saveText}」的录音？`)) return;
        await deleteParentClip(row.id);
        rerenderClipRecorders();
      }
    });
  });
}

async function renderPhraseRecorder() {
  const container = document.getElementById("phrase-recorder");
  if (!container) return;
  const groups = (await loadFocus()).phrases || [];
  if (groups.length === 0) {
    container.innerHTML = `<p class="empty-state-message">还没有短句。</p>`;
    return;
  }
  const clips = new Map((await getAllParentClips()).map((clip) => [clip.id, clip]));
  const lessons = byLesson(groups, "短句").map((lesson) => ({
    name: lesson.name,
    blocks: lesson.items.map((group) =>
      (group.lines || []).map((text) => ({ id: phraseClipId(text), text, saveText: text }))
    ),
  }));
  drawClipRecorder(container, "phrases", lessons, clips, "句（同一句只要录一次）");
}

// Each question is two takes: the question as you'd ask it, and how she
// might answer it, in her own words (我叫…, 我…岁).
async function renderQuestionRecorder() {
  const container = document.getElementById("question-recorder");
  if (!container) return;
  const questions = (await loadFocus()).questions || [];
  if (questions.length === 0) {
    container.innerHTML = `<p class="empty-state-message">还没有问题。</p>`;
    return;
  }
  const clips = new Map((await getAllParentClips()).map((clip) => [clip.id, clip]));
  const lessons = byLesson(questions, "问题").map((lesson) => ({
    name: lesson.name,
    blocks: lesson.items.map(({ q }) => [
      { id: questionClipId(q), label: "问", text: q, saveText: q },
      { id: answerClipId(q), label: "答", text: "她可以怎么回答（示范）", saveText: `${q}（示范回答）` },
    ]),
  }));
  drawClipRecorder(container, "questions", lessons, clips, "段");
}

// ---------- learning-order reorder tool ----------

function moveInLearningOrder(progress, charMap, char, dir) {
  const allChars = Array.from(charMap.values());
  const order = getCharacterOrder(progress, allChars);
  const upcoming = order.filter((c) => !progress.characters[c]);
  const uIdx = upcoming.indexOf(char);
  const swapWith = upcoming[uIdx + dir];
  if (!swapWith) return; // already at the boundary of the upcoming list
  const i = order.indexOf(char);
  const j = order.indexOf(swapWith);
  [order[i], order[j]] = [order[j], order[i]];
  progress.characterOrder = order;
  saveProgress(progress);
}

function renderReorderList(progress, charMap) {
  const container = document.getElementById("reorder-list");
  if (!container) return;
  const allChars = Array.from(charMap.values());
  const order = getCharacterOrder(progress, allChars);
  const byChar = new Map(allChars.map((e) => [e.char, e]));
  const upcoming = order.filter((c) => !progress.characters[c]).slice(0, 20);

  if (upcoming.length === 0) {
    container.innerHTML = `<p class="empty-state-message">所有字都已经开始学了。</p>`;
    return;
  }

  container.innerHTML = upcoming
    .map((char, i) => {
      const entry = byChar.get(char);
      return `
        <div class="reorder-row">
          <span class="reorder-num">${i + 1}</span>
          <span class="reorder-char">${char}</span>
          <span class="reorder-meta">${entry ? `${entry.pinyin} · ${entry.meaning}` : ""}</span>
          <span class="reorder-controls">
            <button type="button" class="icon-button reorder-btn" data-char="${char}" data-dir="-1" ${i === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="icon-button reorder-btn" data-char="${char}" data-dir="1" ${i === upcoming.length - 1 ? "disabled" : ""}>↓</button>
          </span>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".reorder-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      moveInLearningOrder(progress, charMap, btn.dataset.char, Number(btn.dataset.dir));
      renderReorderList(progress, charMap);
    });
  });
}

// Newest first, capped at 10 — sessionLog itself already caps at 60
// entries, but the parent only needs a recent-activity glance here.
function renderSessionHistory(progress, charMap) {
  const container = document.getElementById("session-history-list");
  const entries = [...(progress.sessionLog || [])].reverse().slice(0, 10);

  if (entries.length === 0) {
    container.innerHTML = `<p class="empty-state-message">还没有学习记录。</p>`;
    return;
  }

  container.innerHTML = entries
    .map((entry) => {
      const chars = entry.newChars
        .map((char) => {
          const stars = STAR_EMOJI[entry.exitStars?.[char]] || "";
          return `<span class="history-char">${char}${stars ? ` ${stars}` : ""}</span>`;
        })
        .join(" ");
      const throttleNote = entry.throttled ? `（复习较多，今天少学了新字）` : "";
      return `
        <div class="history-row">
          <span class="history-date">${entry.date}</span>
          <span class="history-chars">${chars || "（只复习，没有新字）"}</span>
          <span class="history-note">${throttleNote}</span>
        </div>
      `;
    })
    .join("");
}

// Checks whether the very next new-character triple she'll actually be
// taught already has a written story — a parent-facing heads-up, not
// something the session itself needs (it already skips gracefully on a
// miss). warmStoriesCache() is a no-op after the first call anywhere.
async function checkMissingImages(progress, charMap) {
  const chars = Object.keys(progress.characters);
  const missing = [];

  for (const char of chars) {
    try {
      const res = await fetch(`assets/img/${encodeURIComponent(char)}.png`, { method: "HEAD" });
      if (!res.ok) missing.push(char);
    } catch {
      missing.push(char);
    }
  }

  const textarea = document.getElementById("missing-images-list");
  if (textarea) {
    textarea.value = missing.length > 0 ? missing.join("") : "太棒了，所有插图都齐了！";
  }
}

function wireEvents(progress, charMap, onChange) {
  document.getElementById("btn-import-known").addEventListener("click", () => {
    const text = document.getElementById("known-chars-input").value;
    const chars = extractChineseCharacters(text);
    const today = todayLocalDateString();

    let added = 0;
    let alreadyKnown = 0;
    let unsupported = 0;

    for (const char of new Set(chars)) {
      if (!charMap.has(char)) {
        unsupported++;
        continue;
      }
      if (progress.characters[char]) {
        alreadyKnown++;
        continue;
      }
      seedCharacter(progress, char, { box: 4, source: "known-import", dateLearned: today });
      added++;
    }

    saveProgress(progress);
    document.getElementById(
      "known-import-result"
    ).textContent = `已导入 ${added} 个字（${alreadyKnown} 个已经在学习中，${unsupported} 个字不在这 200 字的范围内）。`;
    document.getElementById("known-chars-input").value = "";
    renderProgressTable(progress, charMap);
    checkMissingImages(progress, charMap);
    onChange?.();
  });

  document.getElementById("daily-new-count").addEventListener("change", (e) => {
    progress.settings.dailyNewCount = Number(e.target.value);
    saveProgress(progress);
  });

  document.getElementById("panda-name-input").addEventListener("change", (e) => {
    progress.pandaName = e.target.value.trim() || "熊猫";
    saveProgress(progress);
  });

  document.getElementById("start-date-input").addEventListener("change", (e) => {
    progress.settings.startDate = e.target.value;
    saveProgress(progress);
  });

  document.getElementById("paused-toggle").addEventListener("change", (e) => {
    progress.settings.paused = e.target.checked;
    saveProgress(progress);
    onChange?.();
  });

  document.getElementById("btn-export").addEventListener("click", () => {
    const json = exportProgressJson(progress);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hanzi-garden-progress-${todayLocalDateString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("btn-import-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const confirmed = confirm("导入会覆盖当前的学习进度，确定要继续吗？");
    if (!confirmed) {
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = importProgressJson(reader.result);
        saveProgress(imported);
        alert("导入成功！页面将会刷新。");
        location.reload();
      } catch {
        alert("这个文件看起来不是有效的进度文件，当前进度没有改变。");
      }
    };
    reader.onerror = () => alert("读取文件失败，当前进度没有改变。");
    reader.readAsText(file);
    e.target.value = "";
  });

  document.getElementById("btn-copy-missing").addEventListener("click", async () => {
    const textarea = document.getElementById("missing-images-list");
    try {
      await navigator.clipboard.writeText(textarea.value);
    } catch {
      textarea.select();
      document.execCommand("copy");
    }
  });
}
