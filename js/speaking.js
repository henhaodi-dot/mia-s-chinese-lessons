// 说说话 (speaking room) — the primary v3 activity. The panda is her
// conversation partner; each visit is a lively mix of speak-and-replay
// activities, all built on the same loop: panda models → she records →
// she hears herself → compares 🐼/🌸 → participation star.
//
// Activities:
//   A1 跟我说      echo words       (warm-up)
//   A2 跟我读句子   echo sentences   (warm-up)
//   A3 熊猫问你     mini-dialogue    (meaty, conversation)
//   A4 讲故事       retell a line    (meaty)
//   A5 大声说       say it loud      (energy break — no recording, volume fun)
//   A0 跟我说短句   parent-recorded phrase echoes (重点字 lessons)
//   A6 你来回答     parent-recorded questions she answers in her own words
//
// A visit picks 3–4 of these (a warm-up first, a meaty one in the middle,
// A5 as an optional break), then ends on a voice-collection summary.
// Recording never fails her: no mic just skips the room, a silent take gets
// one warm retry then passes.

import { playLine, playSequence } from "./audio.js";
import { todayLocalDateString, daysBetweenLocalDateStrings, saveProgress } from "./progress.js";
import { isDue } from "./scheduler.js";
import { isResting } from "./rest.js";
import { isRecordingSupported, ensureMicPermission, recordWithUI, playBlob } from "./recorder.js";
import { saveRecording, getAllParentClips, phraseClipId, questionClipId, answerClipId } from "./recordings.js";
import { loadDialogues, loadFocus } from "./data.js";
import { focusOrder, splitFocusPicks, pickPhraseGroups, pickQuestions } from "./focus.js";
import { getAllStories, warmStoriesCache } from "./stories.js";
import { runVoiceGallery } from "./voiceGallery.js";
import { RunAborted, enterScreen, leaveScreen, sleep, waitForTap, waitForClick, waitForAnyClick, untilAborted, onAbortOfCurrentRun } from "./nav.js";

const A1_WORD_COUNT = 4;
const A2_SENTENCE_COUNT = 3;
const A3_EXCHANGE_COUNT = 2;
const A5_ITEM_COUNT = 7;
const PUNCT = /[，。！？、；：""''…—·]/;

function el(html) {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function shuffle(array) {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// This visit's 重点字 (focus.js), set when the room opens. Module-level
// rather than threaded through every activity's signature: one visit runs
// at a time, and it's only read by pickWeightedChars below.
let visitFocusSet = new Set();

// Weighted toward due + shaky + recently-learned, sampled without
// replacement. Shared by A1/A2/A5. With a 重点字 list active, about half the
// picks come from it.
function pickWeightedChars(progress, charMap, count) {
  const today = todayLocalDateString();
  const scored = Object.keys(progress.characters)
    .filter((char) => !isResting(progress.characters[char], today)) // resting chars rest everywhere
    .map((char) => charMap.get(char))
    .filter(Boolean)
    .map((entry) => {
      const state = progress.characters[entry.char];
      let weight = 1;
      if (isDue(state, today)) weight += 3;
      if (state.shaky) weight += 2;
      const daysSince = state.dateLearned
        ? daysBetweenLocalDateStrings(state.dateLearned, today)
        : 999;
      if (daysSince <= 2) weight += 3;
      return { entry, char: entry.char, weight };
    });

  const sample = (candidates, n) => {
    const picked = [];
    const pool = [...candidates];
    while (picked.length < n && pool.length > 0) {
      const total = pool.reduce((sum, s) => sum + s.weight, 0);
      let roll = Math.random() * total;
      let idx = 0;
      for (; idx < pool.length; idx++) {
        roll -= pool[idx].weight;
        if (roll <= 0) break;
      }
      idx = Math.min(idx, pool.length - 1);
      picked.push(pool[idx].entry);
      pool.splice(idx, 1);
    }
    return picked;
  };
  if (visitFocusSet.size === 0) return sample(scored, count);
  return splitFocusPicks(scored, visitFocusSet, count, sample);
}

// ---------- shared record → playback → compare → star beat ----------

// `playModel` (optional) replaces the spoken-line model: the phrase echoes
// play a parent's recording instead of a generated line.
async function echoOnce(container, stream, { showHtml, modelKeys, playModel, saveId, saveMeta, compareModelKey }) {
  const model = playModel || (() => playSequence(modelKeys));
  container.replaceChildren(el(showHtml));
  await model();

  await playLine("echoInstruction");
  let take = await recordWithUI(container, stream);
  if (!take.hadSpeech) {
    await playLine("echoRetry");
    take = await recordWithUI(container, stream);
  }

  await playLine("listenToYourself");
  await playBlob(take.blob);

  if (saveId) {
    // IndexedDB and the fetches below resolve on their own callbacks —
    // wrapped so leaving the room mid-save can't let the run resume later.
    await untilAborted(saveRecording({
      id: saveId,
      blob: take.blob,
      durationMs: take.durationMs,
      rms: take.rms,
      createdAt: Date.now(),
      modelKey: compareModelKey, // so the gallery can replay the model
      ...saveMeta,
    }));
  }

  await showCompare(container, playModel || (() => playLine(compareModelKey)), take.blob);
  return 1;
}

async function showCompare(container, replayModel, blob) {
  const screen = el(`
    <div class="session-content">
      <div class="big-emoji echo-star">⭐</div>
      <div class="echo-compare-row">
        <button type="button" class="icon-button echo-compare-button" id="btn-replay-model" aria-label="再听一次熊猫的读音">🐼</button>
        <button type="button" class="icon-button echo-compare-button" id="btn-replay-mine" aria-label="再听一次我的声音">🌸</button>
      </div>
      <button type="button" class="big-button" id="btn-echo-continue">继续</button>
    </div>
  `);
  container.replaceChildren(screen);
  await playLine("echoDone");
  screen.querySelector("#btn-replay-model").addEventListener("click", () => replayModel().catch(() => {}));
  screen.querySelector("#btn-replay-mine").addEventListener("click", () => playBlob(blob).catch(() => {}));
  await waitForClick(screen.querySelector("#btn-echo-continue"));
}

// ---------- A1 跟我说 (echo words) ----------

async function runEchoWords(container, stream, progress, charMap) {
  const items = pickWeightedChars(progress, charMap, A1_WORD_COUNT);
  if (items.length === 0) return 0;
  await playLine("echoWordIntro");
  let n = 0;
  for (const entry of items) {
    n += await echoOnce(container, stream, {
      showHtml: `<div class="session-content"><div class="speaking-modeler">🐼</div><div class="big-character echo-word-text">${entry.word}</div></div>`,
      modelKeys: [`char_${entry.char}`, `word_${entry.char}`],
      saveId: `word_${entry.char}`,
      saveMeta: { char: entry.char, kind: "word", text: entry.word },
      compareModelKey: `word_${entry.char}`,
    });
  }
  return n;
}

// ---------- A2 跟我读句子 (echo sentences) ----------

// Known characters highlighted; unknown ones get a small pinyin ruby above
// (their own standalone pinyin from charMap — no fragile sentence-pinyin
// parsing needed).
function renderSentenceHtml(sentence, progress, charMap) {
  let html = "";
  for (const ch of sentence) {
    if (PUNCT.test(ch)) {
      html += `<span class="sent-punct">${ch}</span>`;
      continue;
    }
    const entry = charMap.get(ch);
    if (progress.characters[ch]) {
      html += `<span class="sent-known">${ch}</span>`;
    } else if (entry) {
      html += `<ruby class="sent-unknown">${ch}<rt>${entry.pinyin}</rt></ruby>`;
    } else {
      html += `<span>${ch}</span>`;
    }
  }
  return html;
}

async function runEchoSentences(container, stream, progress, charMap) {
  const items = pickWeightedChars(progress, charMap, A2_SENTENCE_COUNT);
  if (items.length === 0) return 0;
  await playLine("echoSentenceIntro");
  let n = 0;
  for (const entry of items) {
    const sentenceHtml = renderSentenceHtml(entry.sentence, progress, charMap);
    n += await echoOnce(container, stream, {
      showHtml: `<div class="session-content"><div class="speaking-modeler">🐼</div><div class="speaking-sentence">${sentenceHtml}</div></div>`,
      modelKeys: [`sentence_${entry.char}`],
      saveId: `sentence_${entry.char}`,
      saveMeta: { char: entry.char, kind: "sentence", text: entry.sentence },
      compareModelKey: `sentence_${entry.char}`,
    });
  }
  return n;
}

// ---------- A0 跟我说短句 (parent-recorded phrase echoes) ----------
//
// Short phrases from data/focus.json, grouped short → long (弟弟笑 →
// 弟弟哈哈笑): say the core first, then the longer version. The model voice
// is a parent's own recording from Parent Corner; a line nobody has
// recorded yet is simply left out, and a group with no recorded lines
// doesn't appear at all, so she never meets a silent model.

// Whole groups are taken (a rhyme only works in order) until about this
// many lines: one 4-line rhyme, or two 2-line pairs. Every line is a full
// listen → say → hear yourself beat, so more than ~4 drags for a child.
const A0_LINE_TARGET = 4;

// Groups trimmed to their recorded lines: [{ key, lines: [{ text, clip }] }].
async function loadRecordedPhraseGroups(focusData) {
  const clips = new Map((await getAllParentClips()).map((clip) => [clip.id, clip]));
  return (focusData.phrases || [])
    .map((group) => ({
      key: (group.lines || []).join("/"),
      lesson: group.lesson,
      lines: (group.lines || [])
        .map((text) => ({ text, clip: clips.get(phraseClipId(text)) }))
        .filter((line) => line.clip && line.clip.blob),
    }))
    .filter((group) => group.lines.length > 0);
}

// How many practised group keys to remember. Must stay above the number of
// phrase groups (~50 after lessons 3–5): a key that falls off the end looks
// "never practised" again and jumps the queue, so a cap below the group
// count would keep replaying the same few groups.
const RECENT_PHRASE_GROUPS_CAP = 200;

function rememberPhraseGroup(progress, key) {
  if (!progress.speaking) progress.speaking = {};
  const recent = (progress.speaking.recentPhraseGroups || []).filter((k) => k !== key);
  recent.push(key);
  progress.speaking.recentPhraseGroups = recent.slice(-RECENT_PHRASE_GROUPS_CAP);
  saveProgress(progress);
}

function makeRunEchoPhrases(groups) {
  return async function runEchoPhrases(container, stream, progress, charMap) {
    // Newest lesson leads, the rest rotates by staleness (see focus.js).
    const chosen = pickPhraseGroups(groups, progress.speaking?.recentPhraseGroups || [], A0_LINE_TARGET, shuffle);
    if (chosen.length === 0) return 0;
    await playLine("echoSentenceIntro");
    let n = 0;
    for (const group of chosen) {
      for (const { text, clip } of group.lines) {
        const phraseHtml = renderSentenceHtml(text, progress, charMap);
        n += await echoOnce(container, stream, {
          showHtml: `<div class="session-content"><div class="speaking-modeler">🐼</div><div class="speaking-sentence">${phraseHtml}</div></div>`,
          playModel: () => playBlob(clip.blob),
          saveId: phraseClipId(text),
          saveMeta: { kind: "phrase", text },
        });
      }
      rememberPhraseGroup(progress, group.key);
    }
    return n;
  };
}

// ---------- A6 你来回答 (answer in her own words) ----------
//
// The school lessons are full of questions about herself (你叫什么名字？
// 你几岁？你在哪里？). Echoing the textbook's answers would have her say
// "我七岁" whatever her age, and A3's answer cards make her choose rather
// than produce. So here a parent's recorded question plays, she answers
// however she likes, and only then does the parent's model answer play
// (recorded on the tablet, never in the repo: it's her real age, birthday).
// Answering first is the point: the model is a safety net, not a script.
// If she stayed silent, the model is followed by one more go ("你也来说一说")
// so the round still ends with her voice, never with a stuck silence.

const A6_QUESTION_COUNT = 2;

// [{ key, lesson, q, question: clip, answer: clip | undefined }], focus.json
// order, only questions whose question clip is recorded (the model answer is
// optional: without it she just answers and hears herself).
async function loadRecordedQuestions(focusData) {
  const clips = new Map((await getAllParentClips()).map((clip) => [clip.id, clip]));
  const hasBlob = (clip) => clip && clip.blob && clip.blob.size > 0;
  return (focusData.questions || [])
    .map((item) => ({
      key: item.q,
      lesson: item.lesson,
      q: item.q,
      question: clips.get(questionClipId(item.q)),
      answer: clips.get(answerClipId(item.q)),
    }))
    .filter((item) => hasBlob(item.question))
    .map((item) => ({ ...item, answer: hasBlob(item.answer) ? item.answer : undefined }));
}

function rememberQuestion(progress, key) {
  if (!progress.speaking) progress.speaking = {};
  const recent = (progress.speaking.recentQuestions || []).filter((k) => k !== key);
  recent.push(key);
  progress.speaking.recentQuestions = recent.slice(-RECENT_PHRASE_GROUPS_CAP);
  saveProgress(progress);
}

async function answerOnce(container, stream, item) {
  container.replaceChildren(
    el(`
      <div class="session-content">
        <div class="speaking-modeler">💬</div>
        <div class="dialogue-question">${item.q}</div>
      </div>
    `)
  );
  await playBlob(item.question.blob);
  await playLine("qaYourTurn");
  let take = await recordWithUI(container, stream);

  if (item.answer) {
    container.replaceChildren(
      el(`
        <div class="session-content">
          <div class="speaking-modeler">💬</div>
          <div class="dialogue-question-small">${item.q}</div>
        </div>
      `)
    );
    await playLine("qaModel");
    await playBlob(item.answer.blob);
    if (!take.hadSpeech) {
      await playLine("qaTryToo");
      take = await recordWithUI(container, stream);
    }
  } else if (!take.hadSpeech) {
    await playLine("echoRetry");
    take = await recordWithUI(container, stream);
  }

  await playLine("listenToYourself");
  await playBlob(take.blob);

  await untilAborted(saveRecording({
    id: `qa_${item.q}`,
    blob: take.blob,
    durationMs: take.durationMs,
    rms: take.rms,
    createdAt: Date.now(),
    char: null,
    kind: "answer",
    text: item.q,
  }));

  // 💬 replays how a grown-up answered (or, with no model, the question).
  const replay = item.answer || item.question;
  await showCompare(container, () => playBlob(replay.blob), take.blob);
  return 1;
}

function makeRunAnswerQuestions(questions) {
  return async function runAnswerQuestions(container, stream, progress) {
    const chosen = pickQuestions(questions, progress.speaking?.recentQuestions || [], A6_QUESTION_COUNT, shuffle);
    if (chosen.length === 0) return 0;
    await playLine("qaIntro");
    let n = 0;
    for (const item of chosen) {
      n += await answerOnce(container, stream, item);
      rememberQuestion(progress, item.key);
    }
    return n;
  };
}

// ---------- A3 熊猫问你 (panda asks you) ----------

function pickDialogues(progress, dialogues, count) {
  if (dialogues.length === 0) return [];
  const recent = new Set((progress.speaking?.recentDialogueIds || []).slice(-8));
  const fresh = shuffle(dialogues.filter((d) => !recent.has(d.id)));
  const stale = shuffle(dialogues.filter((d) => recent.has(d.id)));
  return [...fresh, ...stale].slice(0, count);
}

function rememberDialogue(progress, id) {
  if (!progress.speaking) progress.speaking = {};
  if (!progress.speaking.recentDialogueIds) progress.speaking.recentDialogueIds = [];
  progress.speaking.recentDialogueIds.push(id);
  progress.speaking.recentDialogueIds = progress.speaking.recentDialogueIds.slice(-16);
  saveProgress(progress);
}

async function runOneDialogue(container, stream, dialogue) {
  // panda asks
  container.replaceChildren(
    el(`
      <div class="session-content">
        <div class="speaking-modeler">🐼</div>
        <div class="dialogue-question">${dialogue.pandaQuestion}</div>
      </div>
    `)
  );
  await playLine(dialogue.pandaQuestionAudioKey);

  // three answer cards — every answer is valid
  const screen = el(`
    <div class="session-content">
      <div class="dialogue-question-small">${dialogue.pandaQuestion}</div>
      <div class="dialogue-answers"></div>
    </div>
  `);
  const grid = screen.querySelector(".dialogue-answers");
  for (const answer of dialogue.answers) {
    const card = el(`
      <button type="button" class="dialogue-answer-card" data-key="${answer.audioKey}">
        <span class="dialogue-answer-emoji">${answer.emoji}</span>
        <span class="dialogue-answer-text">${answer.text}</span>
      </button>
    `);
    card.addEventListener("click", () => playLine(answer.audioKey).catch(() => {})); // hear it on tap
    grid.appendChild(card);
  }
  container.replaceChildren(screen);

  const chosenCard = await waitForTap(grid, ".dialogue-answer-card");
  const answer = dialogue.answers.find((a) => a.audioKey === chosenCard.dataset.key);

  // she SAYS her answer (records) — the recording is the point, not a score
  await echoOnce(container, stream, {
    showHtml: `<div class="session-content"><div class="dialogue-answer-emoji big">${answer.emoji}</div><div class="big-character echo-word-text">${answer.text}</div></div>`,
    modelKeys: [answer.audioKey],
    saveId: `dialogue_${answer.audioKey}`,
    saveMeta: { char: null, kind: "dialogue", text: answer.text },
    compareModelKey: answer.audioKey,
  });

  // panda responds to her choice
  const followUp = dialogue.pandaFollowUps[answer.audioKey];
  if (followUp) {
    container.replaceChildren(
      el(`
        <div class="session-content">
          <div class="speaking-modeler">🐼</div>
          <div class="dialogue-followup">${followUp.text}</div>
        </div>
      `)
    );
    await playLine(followUp.audioKey);
    await sleep(700);
  }
  return 1;
}

async function runDialogues(container, stream, progress) {
  const dialogues = await untilAborted(loadDialogues());
  const chosen = pickDialogues(progress, dialogues, A3_EXCHANGE_COUNT);
  if (chosen.length === 0) return 0;
  await playLine("dialogueIntro");
  let n = 0;
  for (const dialogue of chosen) {
    n += await runOneDialogue(container, stream, dialogue);
    rememberDialogue(progress, dialogue.id);
  }
  return n;
}

// ---------- A4 讲故事 (retell a story line) ----------

function firstSentenceOf(text) {
  const match = text.match(/^[^。！？]*[。！？]?/);
  return match ? match[0] : text;
}

async function runStoryRetell(container, stream, progress, charMap) {
  await untilAborted(warmStoriesCache());
  const stories = await untilAborted(getAllStories());
  if (stories.length === 0) return 0;

  // Prefer a story whose characters she mostly knows.
  const known = new Set(Object.keys(progress.characters));
  const scored = stories
    .map((s) => ({ s, knownCount: (s.chars || []).filter((c) => known.has(c)).length }))
    .sort((a, b) => b.knownCount - a.knownCount);
  const story = scored[Math.floor(Math.random() * Math.min(3, scored.length))].s;

  // panda tells the whole story
  await playLine("storyRetellIntro");
  container.replaceChildren(
    el(`
      <div class="session-content">
        <div class="speaking-modeler">🐼</div>
        <p class="speaking-sentence">${renderSentenceHtml(story.text, progress, charMap)}</p>
      </div>
    `)
  );
  await playLine(story.audioKey);
  await sleep(500);

  // she retells the first line (she just heard the whole story, so no
  // separate per-line model audio is needed — she echoes from memory)
  const line = firstSentenceOf(story.text);
  await playLine("sayThisLine");
  const n = await echoOnce(container, stream, {
    showHtml: `<div class="session-content"><div class="speaking-retell-label">跟熊猫讲这一句：</div><p class="speaking-sentence">${renderSentenceHtml(line, progress, charMap)}</p></div>`,
    modelKeys: [story.audioKey],
    saveId: `storyline_${story.audioKey}`,
    saveMeta: { char: null, kind: "storyline", text: line },
    compareModelKey: story.audioKey,
  });
  return n;
}

// ---------- A5 大声说 (say it loud) — energy break, no recording ----------

async function runSayItLoud(container, stream, progress, charMap) {
  const items = pickWeightedChars(progress, charMap, A5_ITEM_COUNT);
  if (items.length === 0) return 0;

  await playLine("sayLoudIntro");

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return 0; // no Web Audio — skip the break rather than crash the room
  const actx = new AudioContextClass();
  let source;
  let analyser;
  try {
    source = actx.createMediaStreamSource(stream);
    analyser = actx.createAnalyser();
  } catch {
    // An ended stream throws here — skip the break, but never leak the
    // context (the tablet only allows a handful at once).
    actx.close().catch(() => {});
    return 0;
  }
  analyser.fftSize = 512;
  source.connect(analyser);
  const data = new Float32Array(analyser.fftSize);

  // Listens for `ms`, live-scaling the on-screen word with her volume;
  // returns the peak RMS heard. Completion is driven by a real setTimeout,
  // not the sampling loop — a rAF/interval can pause or throttle in a
  // backgrounded tab, and the round must never hang waiting on it. Leaving
  // the room ends it immediately.
  function listenVolume(wordEl, ms) {
    return new Promise((resolve, reject) => {
      let peak = 0;
      const sample = setInterval(() => {
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        if (rms > peak) peak = rms;
        if (wordEl) wordEl.style.transform = `scale(${1 + Math.min(1.4, rms * 9)})`;
      }, 80);
      const timer = setTimeout(() => {
        clearInterval(sample);
        offAbort();
        resolve(peak);
      }, ms);
      const offAbort = onAbortOfCurrentRun(() => {
        clearInterval(sample);
        clearTimeout(timer);
        reject(new RunAborted());
      });
    });
  }

  try {
    let i = 0;
    for (const entry of items) {
      const listenMs = Math.max(1400, 2600 - i * 160); // speeds up
      const screen = el(`
        <div class="session-content">
          <div class="loud-banner">🔊 大声说！</div>
          <div class="loud-word">${entry.word}</div>
        </div>
      `);
      container.replaceChildren(screen);
      await playLine(`word_${entry.char}`);
      const peak = await listenVolume(screen.querySelector(".loud-word"), listenMs);
      // a little cheer scaled to how loud she was
      screen.querySelector(".loud-word").classList.add(peak > 0.08 ? "loud-big" : "loud-ok");
      await sleep(350);
      i++;
    }
  } finally {
    source.disconnect();
    actx.close().catch(() => {});
  }
  return 0; // energy break — nothing saved
}

// ---------- visit orchestration ----------

// With recorded phrases available, the phrase echoes open the visit — they
// are the current focus — and the rest of the visit is one activity shorter
// so the total length stays about the same. Recorded questions likewise take
// the meaty slot (A6 is the most conversation-like activity there is).
function buildVisit(phraseGroups = [], questions = []) {
  const warmups = shuffle([runEchoWords, runEchoSentences]);
  const meaty = shuffle([runDialogues, runStoryRetell]);
  const order = [warmups[0], meaty[0]];
  const wantFour = Math.random() < 0.5;
  if (wantFour) {
    order.push(runSayItLoud); // energy break
    order.push(warmups[1]);
  } else {
    order.push(Math.random() < 0.5 ? warmups[1] : meaty[1]);
  }
  if (phraseGroups.length > 0) order[0] = makeRunEchoPhrases(phraseGroups);
  if (questions.length > 0) order[1] = makeRunAnswerQuestions(questions);
  return order;
}

// ---------- room shell ----------

async function showMessage(container, emoji, text, { withGallery = false } = {}) {
  container.replaceChildren(
    el(`
      <div class="session-content">
        <div class="big-emoji">${emoji}</div>
        <p class="speaking-summary">${text}</p>
        <div class="speaking-end-buttons">
          ${withGallery ? `<button type="button" class="big-button" id="btn-voice-gallery">🎵 听听我的声音</button>` : ""}
          <button type="button" class="big-button" id="btn-speaking-done">回到花园</button>
        </div>
      </div>
    `)
  );
  const choices = [[container.querySelector("#btn-speaking-done"), "done"]];
  const gallery = container.querySelector("#btn-voice-gallery");
  if (gallery) choices.push([gallery, "gallery"]);
  const action = await waitForAnyClick(choices);
  if (action === "gallery") await runVoiceGallery(container);
  return action;
}

async function showSummary(container, count) {
  let action;
  do {
    container.replaceChildren(
      el(`
        <div class="session-content">
          <div class="big-emoji speaking-cheer">🎤🐼</div>
          <p class="speaking-summary">今天录了 ${count} 个声音！</p>
          <div class="speaking-end-buttons">
            <button type="button" class="big-button" id="btn-voice-gallery">🎵 听听我的声音</button>
            <button type="button" class="big-button" id="btn-speaking-done">回到花园</button>
          </div>
        </div>
      `)
    );
    await playLine("speakingSummary");
    action = await waitForAnyClick([
      [container.querySelector("#btn-voice-gallery"), "gallery"],
      [container.querySelector("#btn-speaking-done"), "done"],
    ]);
    if (action === "gallery") await runVoiceGallery(container);
  } while (action === "gallery");
}

// Resolves when she leaves via 回到花园; rejects with RunAborted if she leaves
// via the back button / 🏠 (app.js swallows that). The mic is released and
// the screen hidden in `finally` either way.
export async function runSpeakingRoom(progress, charMap) {
  const container = document.getElementById("speaking-content");
  const run = enterScreen("screen-speaking");
  let stream = null;

  try {
    if (!isRecordingSupported()) {
      await showMessage(container, "🐼", "这台设备好像不能录音，我们下次再一起说话吧！");
      return;
    }

    await playLine("speakingWelcome");

    stream = await ensureMicPermission(container, progress);
    if (!stream) {
      await showMessage(container, "🐼🎤", "熊猫需要麦克风才能听你说话。请家长在设置里打开麦克风，再回来玩。");
      return;
    }

    if (Object.keys(progress.characters).length === 0) {
      await showMessage(container, "🐼", "还没有学过的字，先去认认字种一颗种子吧！");
      return;
    }
    const focusData = await untilAborted(loadFocus());
    visitFocusSet = new Set(focusOrder(focusData, charMap));
    const phraseGroups = await untilAborted(loadRecordedPhraseGroups(focusData));
    const questions = await untilAborted(loadRecordedQuestions(focusData));

    let recorded = 0;
    for (const activity of buildVisit(phraseGroups, questions)) {
      recorded += await activity(container, stream, progress, charMap);
    }
    await showSummary(container, recorded);
  } finally {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    container.replaceChildren();
    leaveScreen("screen-speaking", run);
  }
}
