(function () {
  "use strict";

  const STORAGE_KEYS = {
    PROGRESS: "osd_b2_progress_v1",
    DAILY: "osd_b2_daily_v1",
    CUSTOM: "osd_b2_custom_words_v1",
    LIBRARY: "osd_b2_library_v1",
    THEME: "osd_b2_theme_v1"
  };

  // --- State ---
  let allWords = [];
  let progressMap = loadJSON(STORAGE_KEYS.PROGRESS, {});
  let dailyState = loadJSON(STORAGE_KEYS.DAILY, null);
  let libraryIds = loadJSON(STORAGE_KEYS.LIBRARY, []);

  let currentMode = "daily"; // "daily" | "pack" | "library"
  let currentLevel = "A1";   // used when currentMode === "pack"
  let currentView = "flashcard"; // "flashcard" | "list" | "quiz"

  let filteredDeck = [];
  let fcIndex = 0;

  let quizState = {
    questions: [],
    index: 0,
    answered: false,
    correct: 0,
    wrongWords: []
  };

  // --- Helpers ---
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors
    }
  }

  function getTodayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function toPersianDigits(num) {
    return String(num).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function getArticleClass(wordObj) {
    if (wordObj.article === "der") return "article-der";
    if (wordObj.article === "die") return "article-die";
    if (wordObj.article === "das") return "article-das";
    return "article-other";
  }

  function speakGerman(text) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/\s*\(sich\)/gi, "").replace(/\.\.\./g, " ");
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "de-DE";
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  }

  // --- Data & Daily Deck ---
  function initWords() {
    const base = Array.isArray(window.VOCAB_DATA) ? window.VOCAB_DATA : [];
    const custom = loadJSON(STORAGE_KEYS.CUSTOM, []);
    allWords = [...base, ...custom];
    updateLevelCounts();
  }

  function updateLevelCounts() {
    const counts = { A1: 0, A2: 0, B1: 0, B2: 0 };
    allWords.forEach((w) => {
      if (counts[w.level] !== undefined) counts[w.level]++;
    });
    document.getElementById("countA1").textContent = toPersianDigits(counts.A1);
    document.getElementById("countA2").textContent = toPersianDigits(counts.A2);
    document.getElementById("countB1").textContent = toPersianDigits(counts.B1);
    document.getElementById("countB2").textContent = toPersianDigits(counts.B2);
    updateLibraryCount();
  }

  function isInLibrary(id) {
    return libraryIds.includes(id);
  }

  function toggleLibrary(id) {
    if (!id) return false;
    if (isInLibrary(id)) {
      libraryIds = libraryIds.filter((item) => item !== id);
    } else {
      libraryIds = [...libraryIds, id];
    }
    saveJSON(STORAGE_KEYS.LIBRARY, libraryIds);
    updateLibraryCount();
    return isInLibrary(id);
  }

  function updateLibraryCount() {
    const el = document.getElementById("countLibrary");
    if (el) el.textContent = toPersianDigits(libraryIds.length);
  }

  function ensureDailyDeck(forceRegenerate = false) {
    const today = getTodayStr();
    const goalSelect = document.getElementById("dailyGoalSelect");
    const goal = Number(goalSelect.value) || 300;

    if (
      !forceRegenerate &&
      dailyState &&
      dailyState.date === today &&
      dailyState.goal === goal &&
      Array.isArray(dailyState.ids) &&
      dailyState.ids.length > 0
    ) {
      return;
    }

    // Prioritize: 1) review words, 2) unseen words, 3) known words (shuffled across A1-B2)
    const review = shuffle(allWords.filter((w) => progressMap[w.id] === "review"));
    const unseen = shuffle(allWords.filter((w) => !progressMap[w.id]));
    const known = shuffle(allWords.filter((w) => progressMap[w.id] === "known"));

    const combined = [...review, ...unseen, ...known].slice(0, goal);
    dailyState = {
      date: today,
      goal,
      ids: combined.map((w) => w.id)
    };
    saveJSON(STORAGE_KEYS.DAILY, dailyState);
  }

  function getActiveBaseDeck() {
    if (currentMode === "daily") {
      ensureDailyDeck(false);
      const idSet = new Map(allWords.map((w) => [w.id, w]));
      return dailyState.ids.map((id) => idSet.get(id)).filter(Boolean);
    }
    if (currentMode === "library") {
      const idSet = new Map(allWords.map((w) => [w.id, w]));
      return libraryIds.map((id) => idSet.get(id)).filter(Boolean);
    }
    return allWords.filter((w) => w.level === currentLevel);
  }

  function applyFilters() {
    const baseDeck = getActiveBaseDeck();
    const query = document.getElementById("searchInput").value.trim().toLowerCase();
    const pos = document.getElementById("posFilter").value;
    const status = document.getElementById("statusFilter").value;

    filteredDeck = baseDeck.filter((w) => {
      if (pos !== "all" && w.pos !== pos) return false;
      const st = progressMap[w.id] || "unseen";
      if (status !== "all" && st !== status) return false;

      if (query) {
        const hay = [
          w.word,
          w.article || "",
          w.meaning,
          ...(w.synonyms || []),
          ...(w.antonyms || [])
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (fcIndex >= filteredDeck.length) {
      fcIndex = Math.max(0, filteredDeck.length - 1);
    }

    updateDashboard(baseDeck);
    renderCurrentView();
  }

  function updateDashboard(baseDeck) {
    const total = baseDeck.length;
    let known = 0;
    let review = 0;
    baseDeck.forEach((w) => {
      if (progressMap[w.id] === "known") known++;
      else if (progressMap[w.id] === "review") review++;
    });
    const remaining = total - known;
    const pct = total > 0 ? Math.round((known / total) * 100) : 0;

    const titleEl = document.getElementById("deckTitle");
    const dailyControls = document.getElementById("dailyControls");
    const dailyBadge = document.getElementById("dailyTargetBadge");
    const examBtn = document.getElementById("btnStartPackExam");

    if (currentMode === "daily") {
      const goal = Number(document.getElementById("dailyGoalSelect").value) || 300;
      dailyBadge.textContent = `${toPersianDigits(goal)} کلمه (A1-B2)`;
      titleEl.textContent = `برنامه روزانه ${toPersianDigits(total)} کلمه از A1 تا B2`;
      dailyControls.style.display = "flex";
      examBtn.textContent = `📝 آزمون پایان ${toPersianDigits(goal)} کلمه`;
    } else if (currentMode === "library") {
      titleEl.textContent = `📚 لایبرری من (${toPersianDigits(total)} کلمه ذخیره‌شده)`;
      dailyControls.style.display = "none";
      examBtn.textContent = "📝 آزمون لایبرری من";
    } else {
      titleEl.textContent = `پک تمام کلمات سطح ${currentLevel}`;
      dailyControls.style.display = "none";
      examBtn.textContent = `📝 آزمون پایان سطح ${currentLevel}`;
    }

    document.getElementById("progressText").textContent =
      `${toPersianDigits(known)} از ${toPersianDigits(total)} بلد شد (${toPersianDigits(pct)}٪)`;
    document.getElementById("progressFill").style.width = `${pct}%`;
    document.getElementById("statsKnown").textContent = `بلد شده: ${toPersianDigits(known)}`;
    document.getElementById("statsReview").textContent = `نیاز به مرور: ${toPersianDigits(review)}`;
    document.getElementById("statsRemaining").textContent = `باقی‌مانده: ${toPersianDigits(remaining)}`;
  }

  // --- Views ---
  function renderCurrentView() {
    if (currentView === "flashcard") renderFlashcard();
    else if (currentView === "list") renderList();
    else if (currentView === "quiz") startPackExam();
  }

  function renderFlashcard() {
    const card = document.getElementById("flashcard");
    const libBtn = document.getElementById("btnToggleLibrary");
    card.classList.remove("flipped");

    if (filteredDeck.length === 0) {
      document.getElementById("fcLevel").textContent = "-";
      document.getElementById("fcLevel").removeAttribute("data-level");
      document.getElementById("fcPos").textContent = "-";
      document.getElementById("fcArticle").textContent = "";
      document.getElementById("fcWord").textContent =
        currentMode === "library" ? "لایبرری شما هنوز خالی است" : "کلمه‌ای یافت نشد";
      document.getElementById("fcWord").className = "card-word";
      document.getElementById("fcCounter").textContent = "کارت ۰ از ۰";
      libBtn.classList.remove("saved");
      libBtn.textContent = "📚 ذخیره در لایبرری";
      return;
    }

    const w = filteredDeck[fcIndex];
    const artClass = getArticleClass(w);
    const saved = isInLibrary(w.id);
    libBtn.classList.toggle("saved", saved);
    libBtn.textContent = saved ? "📚 در لایبرری هست (حذف)" : "📚 ذخیره در لایبرری";

    // Front
    const lvlFront = document.getElementById("fcLevel");
    lvlFront.textContent = w.level;
    lvlFront.setAttribute("data-level", w.level);
    document.getElementById("fcPos").textContent = w.pos;

    const artFront = document.getElementById("fcArticle");
    artFront.textContent = w.article ? w.article : "";
    artFront.className = `card-article ${artClass}`;

    const wordFront = document.getElementById("fcWord");
    wordFront.textContent = w.word;
    wordFront.className = `card-word ${artClass}`;

    // Back
    const lvlBack = document.getElementById("fcLevelBack");
    lvlBack.textContent = w.level;
    lvlBack.setAttribute("data-level", w.level);
    document.getElementById("fcPosBack").textContent = w.pos;

    const artBack = document.getElementById("fcArticleBack");
    artBack.textContent = w.article ? w.article : "";
    artBack.className = `card-article-sm ${artClass}`;

    const wordBack = document.getElementById("fcWordBack");
    wordBack.textContent = w.word;
    wordBack.className = `back-word ${artClass}`;

    document.getElementById("fcMeaning").textContent = w.meaning;
    document.getElementById("fcPluralLabel").textContent =
      w.pos === "Verb" ? "صرف گذشته (Präteritum / Perfekt):" : "حالت جمع (Plural):";
    document.getElementById("fcPlural").textContent = w.plural || "-";
    document.getElementById("fcSynonyms").textContent =
      w.synonyms && w.synonyms.length ? w.synonyms.join(" ، ") : "-";
    document.getElementById("fcAntonyms").textContent =
      w.antonyms && w.antonyms.length ? w.antonyms.join(" ، ") : "-";
    document.getElementById("fcExample").textContent = w.example || "-";

    document.getElementById("fcCounter").textContent =
      `کارت ${toPersianDigits(fcIndex + 1)} از ${toPersianDigits(filteredDeck.length)}`;
  }

  function renderList() {
    const container = document.getElementById("wordListContainer");
    const countLabel = document.getElementById("listCountLabel");
    countLabel.textContent = `${toPersianDigits(filteredDeck.length)} کلمه`;

    if (filteredDeck.length === 0) {
      container.innerHTML = `<div class="empty-state">هیچ کلمه‌ای با این فیلتر پیدا نشد.</div>`;
      return;
    }

    container.innerHTML = filteredDeck
      .map((w) => {
        const st = progressMap[w.id] || "unseen";
        const artClass = getArticleClass(w);
        const fullGerman = w.article ? `${w.article} ${w.word}` : w.word;
        const syn = w.synonyms && w.synonyms.length ? w.synonyms.join(", ") : "-";
        const ant = w.antonyms && w.antonyms.length ? w.antonyms.join(", ") : "-";

        return `
          <article class="word-item status-${st}" data-id="${w.id}">
            <div class="word-item-top">
              <div class="word-item-title ${artClass}" dir="ltr">${escapeHTML(fullGerman)}</div>
              <div class="word-item-badges">
                <span class="level-badge" data-level="${w.level}">${w.level}</span>
                <span class="pos-badge">${w.pos}</span>
              </div>
            </div>
            <div class="word-item-meaning">${escapeHTML(w.meaning)}</div>
            <div class="word-item-meta">
              <div><strong>جمع/صرف:</strong> <span dir="ltr">${escapeHTML(w.plural || "-")}</span></div>
              <div><strong>مترادف:</strong> <span dir="ltr">${escapeHTML(syn)}</span></div>
              <div><strong>متضاد:</strong> <span dir="ltr">${escapeHTML(ant)}</span></div>
              ${w.example ? `<div><strong>مثال:</strong> <span dir="ltr">${escapeHTML(w.example)}</span></div>` : ""}
            </div>
            <div class="word-item-actions">
              <button class="speak-btn-inline" data-speak="${escapeHTML(fullGerman)}" title="تلفظ آلمانی">🔊 تلفظ</button>
              <div class="mini-actions">
                <button class="btn btn-sm btn-library ${isInLibrary(w.id) ? "saved" : ""}" data-lib="${w.id}" title="ذخیره در لایبرری">${isInLibrary(w.id) ? "📚 حذف" : "📚 لایبرری"}</button>
                <button class="btn btn-sm ${st === "review" ? "btn-warning" : ""}" data-mark="review" data-id="${w.id}">🔁 مرور</button>
                <button class="btn btn-sm ${st === "known" ? "btn-success" : ""}" data-mark="known" data-id="${w.id}">✓ بلد شدم</button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function buildExamQuestion(word) {
    const types = ["meaning"];
    if (word.pos === "Nomen" && word.article) types.push("article");
    if (word.synonyms && word.synonyms.length > 0) types.push("synonym");
    if (word.example && word.example.toLowerCase().includes(word.word.toLowerCase())) {
      types.push("cloze");
    }

    const chosenType = types[Math.floor(Math.random() * types.length)];

    if (chosenType === "article") {
      return {
        word,
        type: "article",
        typeLabel: "تشخیص آرتیکل",
        promptText: word.word,
        promptArticle: "___",
        subPrompt: "آرتیکل درست این اسم را انتخاب کنید:",
        isCloze: false,
        options: ["der", "die", "das"].map((a) => ({ label: a, isCorrect: a === word.article }))
      };
    }

    if (chosenType === "synonym") {
      const correctSyn = word.synonyms[0];
      const pool = shuffle(
        allWords.filter((w) => {
          const full = w.article ? `${w.article} ${w.word}` : w.word;
          return w.id !== word.id && w.pos === word.pos && full !== correctSyn && w.word !== correctSyn;
        })
      )
        .slice(0, 3)
        .map((w) => (w.article ? `${w.article} ${w.word}` : w.word));
      const opts = shuffle([
        { label: correctSyn, isCorrect: true },
        ...pool.map((p) => ({ label: p, isCorrect: false }))
      ]);
      return {
        word,
        type: "synonym",
        typeLabel: "مترادف آزمونی",
        promptText: word.word,
        promptArticle: word.article || "",
        subPrompt: "کدام گزینه مترادف (Synonym) این کلمه است؟",
        isCloze: false,
        options: opts
      };
    }

    if (chosenType === "cloze") {
      const regex = new RegExp(word.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const masked = word.example.replace(regex, "________");
      const distractors = shuffle(
        allWords.filter((w) => w.id !== word.id && w.pos === word.pos)
      )
        .slice(0, 3)
        .map((w) => w.word);
      const opts = shuffle([
        { label: word.word, isCorrect: true },
        ...distractors.map((d) => ({ label: d, isCorrect: false }))
      ]);
      return {
        word,
        type: "cloze",
        typeLabel: "جای‌خالی (Lückentext)",
        promptText: masked,
        promptArticle: "",
        subPrompt: "کلمه مناسب برای تکمیل جمله آلمانی را انتخاب کنید:",
        isCloze: true,
        options: opts
      };
    }

    // Default: meaning
    const distractors = shuffle(allWords.filter((w) => w.id !== word.id)).slice(0, 3);
    const opts = shuffle([
      { label: word.meaning, isCorrect: true },
      ...distractors.map((d) => ({ label: d.meaning, isCorrect: false }))
    ]);
    return {
      word,
      type: "meaning",
      typeLabel: "معنی کلمه",
      promptText: word.word,
      promptArticle: word.article || "",
      subPrompt: "معنی درست فارسی را انتخاب کنید:",
      isCloze: false,
      options: opts
    };
  }

  function startPackExam() {
    const activeCard = document.getElementById("quizActiveCard");
    const resultCard = document.getElementById("examResultCard");
    activeCard.style.display = "block";
    resultCard.style.display = "none";

    const addWrongBtn = document.getElementById("btnAddWrongToReview");
    addWrongBtn.textContent = "🔁 افزودن به لیست مرور";
    addWrongBtn.disabled = false;

    const addWrongLibBtn = document.getElementById("btnAddWrongToLibrary");
    addWrongLibBtn.textContent = "📚 افزودن به لایبرری";
    addWrongLibBtn.disabled = false;

    const examTitle = document.getElementById("examModeTitle");
    if (currentMode === "daily") {
      const goal = Number(document.getElementById("dailyGoalSelect").value) || 300;
      examTitle.textContent = `آزمون پایان ${toPersianDigits(goal)} کلمه`;
    } else if (currentMode === "library") {
      examTitle.textContent = "آزمون لایبرری من";
    } else {
      examTitle.textContent = `آزمون پایان سطح ${currentLevel}`;
    }

    const baseDeck = getActiveBaseDeck();
    const source = filteredDeck.length >= 4 ? filteredDeck : baseDeck;
    const requestedLen = Number(document.getElementById("examLengthSelect").value) || 20;
    const count = Math.min(requestedLen, source.length);

    quizState = {
      questions: shuffle(source).slice(0, count).map(buildExamQuestion),
      index: 0,
      answered: false,
      correct: 0,
      wrongWords: []
    };

    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const promptWrap = document.querySelector(".quiz-prompt");
    const promptWord = document.getElementById("quizWord");
    const promptArt = document.getElementById("quizArticle");
    const optionsEl = document.getElementById("quizOptions");
    const feedbackEl = document.getElementById("quizFeedback");
    const nextBtn = document.getElementById("btnNextQuiz");
    const lvlEl = document.getElementById("quizLevel");
    const typeBadge = document.getElementById("quizTypeBadge");
    const subPrompt = document.getElementById("quizSubPrompt");

    feedbackEl.textContent = "";
    nextBtn.style.display = "none";
    quizState.answered = false;

    if (quizState.questions.length < 4) {
      promptArt.textContent = "";
      promptWord.textContent = "حداقل ۴ کلمه در این بخش لازم است";
      optionsEl.innerHTML = "";
      return;
    }

    if (quizState.index >= quizState.questions.length) {
      showExamResults();
      return;
    }

    const q = quizState.questions[quizState.index];
    const target = q.word;

    lvlEl.textContent = target.level;
    lvlEl.setAttribute("data-level", target.level);
    typeBadge.textContent = q.typeLabel;
    subPrompt.textContent = q.subPrompt;

    promptWrap.classList.toggle("cloze-mode", q.isCloze);
    promptArt.textContent = q.promptArticle;
    promptArt.className = "card-article-sm quiz-neutral";
    promptWord.textContent = q.promptText;
    promptWord.className = "quiz-neutral";

    const pct = Math.round((quizState.index / quizState.questions.length) * 100);
    document.getElementById("examProgressFill").style.width = `${pct}%`;
    document.getElementById("quizCounter").textContent =
      `سوال ${toPersianDigits(quizState.index + 1)} از ${toPersianDigits(quizState.questions.length)}`;

    optionsEl.innerHTML = q.options
      .map(
        (opt, i) =>
          `<button class="quiz-opt" data-idx="${i}" data-correct="${opt.isCorrect}" dir="${q.type === "meaning" ? "rtl" : "ltr"}">${escapeHTML(opt.label)}</button>`
      )
      .join("");

    updateQuizScore();
  }

  function showExamResults() {
    document.getElementById("quizActiveCard").style.display = "none";
    const resultCard = document.getElementById("examResultCard");
    resultCard.style.display = "block";

    const total = quizState.questions.length;
    const correct = quizState.correct;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const passed = pct >= 60;

    const badge = document.getElementById("resultStatusBadge");
    badge.textContent = passed ? "قبول شدی! (استاندارد ÖSD)" : "نیاز به مرور بیشتر";
    badge.className = passed ? "result-badge" : "result-badge fail";

    document.getElementById("resultScoreText").textContent = `${toPersianDigits(pct)}٪`;
    document.getElementById("resultMetaText").textContent =
      `${toPersianDigits(correct)} پاسخ درست از ${toPersianDigits(total)} سوال`;

    const wrongWrap = document.getElementById("wrongListWrap");
    const wrongItems = document.getElementById("wrongListItems");
    if (quizState.wrongWords.length > 0) {
      wrongWrap.style.display = "block";
      wrongItems.innerHTML = quizState.wrongWords
        .map((w) => {
          const full = w.article ? `${w.article} ${w.word}` : w.word;
          return `
            <div class="wrong-item">
              <strong dir="ltr">${escapeHTML(full)}</strong>
              <span>${escapeHTML(w.meaning)}</span>
              <span class="level-badge" data-level="${w.level}">${w.level}</span>
            </div>
          `;
        })
        .join("");
    } else {
      wrongWrap.style.display = "none";
    }
  }

  function updateQuizScore() {
    const answeredCount = quizState.index + (quizState.answered ? 1 : 0);
    document.getElementById("quizScore").textContent =
      `امتیاز: ${toPersianDigits(quizState.correct)} / ${toPersianDigits(answeredCount)}`;
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function markWord(id, status) {
    if (!id) return;
    if (progressMap[id] === status) {
      delete progressMap[id];
    } else {
      progressMap[id] = status;
    }
    saveJSON(STORAGE_KEYS.PROGRESS, progressMap);
  }

  // --- Event Listeners ---
  function bindEvents() {
    // Theme toggle
    const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
    if (savedTheme === "dark") {
      document.body.classList.add("dark");
      document.getElementById("btnTheme").textContent = "☀️";
    }
    document.getElementById("btnTheme").addEventListener("click", () => {
      const isDark = document.body.classList.toggle("dark");
      localStorage.setItem(STORAGE_KEYS.THEME, isDark ? "dark" : "light");
      document.getElementById("btnTheme").textContent = isDark ? "☀️" : "🌙";
    });

    // Mode navigation (Daily vs Level Packs)
    document.querySelectorAll(".nav-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll(".nav-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        currentMode = pill.dataset.mode;
        if (currentMode === "pack") {
          currentLevel = pill.dataset.level;
        }
        fcIndex = 0;
        applyFilters();
      });
    });

    // Daily settings
    if (dailyState && dailyState.goal) {
      document.getElementById("dailyGoalSelect").value = String(dailyState.goal);
    }
    document.getElementById("dailyGoalSelect").addEventListener("change", () => {
      ensureDailyDeck(true);
      fcIndex = 0;
      applyFilters();
    });
    document.getElementById("btnRegenerateDaily").addEventListener("click", () => {
      ensureDailyDeck(true);
      fcIndex = 0;
      applyFilters();
    });

    // Filters
    document.getElementById("searchInput").addEventListener("input", () => {
      fcIndex = 0;
      applyFilters();
    });
    document.getElementById("posFilter").addEventListener("change", () => {
      fcIndex = 0;
      applyFilters();
    });
    document.getElementById("statusFilter").addEventListener("change", () => {
      fcIndex = 0;
      applyFilters();
    });

    // View switcher
    document.querySelectorAll(".view-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".view-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentView = btn.dataset.view;
        document.querySelectorAll(".view-section").forEach((sec) => sec.classList.remove("active"));
        document.getElementById(`${currentView}View`).classList.add("active");
        renderCurrentView();
      });
    });

    // Flashcard interactions
    const fc = document.getElementById("flashcard");
    fc.addEventListener("click", (e) => {
      if (e.target.closest(".speak-btn")) return;
      fc.classList.toggle("flipped");
    });

    const speakCurrent = (e) => {
      e.stopPropagation();
      const w = filteredDeck[fcIndex];
      if (w) speakGerman(w.article ? `${w.article} ${w.word}` : w.word);
    };
    document.getElementById("fcSpeakFront").addEventListener("click", speakCurrent);
    document.getElementById("fcSpeakBack").addEventListener("click", speakCurrent);

    document.getElementById("btnPrevCard").addEventListener("click", () => {
      if (filteredDeck.length === 0) return;
      fcIndex = (fcIndex - 1 + filteredDeck.length) % filteredDeck.length;
      renderFlashcard();
    });

    document.getElementById("btnNextCard").addEventListener("click", () => {
      if (filteredDeck.length === 0) return;
      fcIndex = (fcIndex + 1) % filteredDeck.length;
      renderFlashcard();
    });

    document.getElementById("btnMarkKnown").addEventListener("click", () => {
      const w = filteredDeck[fcIndex];
      if (!w) return;
      progressMap[w.id] = "known";
      saveJSON(STORAGE_KEYS.PROGRESS, progressMap);
      if (filteredDeck.length > 1) {
        fcIndex = (fcIndex + 1) % filteredDeck.length;
      }
      applyFilters();
    });

    document.getElementById("btnMarkReview").addEventListener("click", () => {
      const w = filteredDeck[fcIndex];
      if (!w) return;
      progressMap[w.id] = "review";
      saveJSON(STORAGE_KEYS.PROGRESS, progressMap);
      if (filteredDeck.length > 1) {
        fcIndex = (fcIndex + 1) % filteredDeck.length;
      }
      applyFilters();
    });

    document.getElementById("btnToggleLibrary").addEventListener("click", () => {
      const w = filteredDeck[fcIndex];
      if (!w) return;
      const saved = toggleLibrary(w.id);
      if (currentMode === "library" && !saved) {
        applyFilters();
      } else {
        const libBtn = document.getElementById("btnToggleLibrary");
        libBtn.classList.toggle("saved", saved);
        libBtn.textContent = saved ? "📚 در لایبرری هست (حذف)" : "📚 ذخیره در لایبرری";
      }
    });

    // Keyboard shortcuts in Flashcard view
    document.addEventListener("keydown", (e) => {
      if (currentView !== "flashcard") return;
      if (document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
      if (!document.getElementById("wordModal").hidden) return;

      if (e.code === "Space") {
        e.preventDefault();
        fc.classList.toggle("flipped");
      } else if (e.code === "ArrowRight") {
        document.getElementById("btnNextCard").click();
      } else if (e.code === "ArrowLeft") {
        document.getElementById("btnPrevCard").click();
      } else if (e.key === "1") {
        document.getElementById("btnMarkReview").click();
      } else if (e.key === "2") {
        document.getElementById("btnMarkKnown").click();
      } else if (e.key.toLowerCase() === "l") {
        document.getElementById("btnToggleLibrary").click();
      } else if (e.key.toLowerCase() === "s") {
        const w = filteredDeck[fcIndex];
        if (w) speakGerman(w.article ? `${w.article} ${w.word}` : w.word);
      }
    });

    // List view delegation
    document.getElementById("hideMeaningsToggle").addEventListener("change", (e) => {
      document.getElementById("wordListContainer").classList.toggle("hide-meanings", e.target.checked);
    });

    document.getElementById("wordListContainer").addEventListener("click", (e) => {
      const speakBtn = e.target.closest("[data-speak]");
      if (speakBtn) {
        speakGerman(speakBtn.dataset.speak);
        return;
      }
      const libBtn = e.target.closest("[data-lib]");
      if (libBtn) {
        toggleLibrary(libBtn.dataset.lib);
        applyFilters();
        return;
      }
      const markBtn = e.target.closest("[data-mark]");
      if (markBtn) {
        markWord(markBtn.dataset.id, markBtn.dataset.mark);
        applyFilters();
      }
    });

    // Start Pack / Daily Exam button
    document.getElementById("btnStartPackExam").addEventListener("click", () => {
      document.querySelectorAll(".view-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.view === "quiz");
      });
      currentView = "quiz";
      document.querySelectorAll(".view-section").forEach((sec) => sec.classList.remove("active"));
      document.getElementById("quizView").classList.add("active");
      startPackExam();
    });

    document.getElementById("examLengthSelect").addEventListener("change", startPackExam);
    document.getElementById("btnRestartExam").addEventListener("click", startPackExam);
    document.getElementById("btnRetakeExam").addEventListener("click", startPackExam);

    document.getElementById("btnBackToCards").addEventListener("click", () => {
      document.querySelectorAll(".view-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.view === "flashcard");
      });
      currentView = "flashcard";
      document.querySelectorAll(".view-section").forEach((sec) => sec.classList.remove("active"));
      document.getElementById("flashcardView").classList.add("active");
      renderFlashcard();
    });

    document.getElementById("btnAddWrongToReview").addEventListener("click", () => {
      quizState.wrongWords.forEach((w) => {
        progressMap[w.id] = "review";
      });
      saveJSON(STORAGE_KEYS.PROGRESS, progressMap);
      applyFilters();
      const btn = document.getElementById("btnAddWrongToReview");
      btn.textContent = "✓ به لیست مرور اضافه شد";
      btn.disabled = true;
    });

    document.getElementById("btnAddWrongToLibrary").addEventListener("click", () => {
      quizState.wrongWords.forEach((w) => {
        if (!isInLibrary(w.id)) {
          libraryIds.push(w.id);
        }
      });
      saveJSON(STORAGE_KEYS.LIBRARY, libraryIds);
      updateLibraryCount();
      const btn = document.getElementById("btnAddWrongToLibrary");
      btn.textContent = "✓ به لایبرری اضافه شد";
      btn.disabled = true;
    });

    // Quiz interactions
    document.getElementById("quizSpeak").addEventListener("click", () => {
      const q = quizState.questions[quizState.index];
      if (!q) return;
      const w = q.word;
      speakGerman(q.isCloze ? w.example : (w.article ? `${w.article} ${w.word}` : w.word));
    });

    document.getElementById("quizOptions").addEventListener("click", (e) => {
      const btn = e.target.closest(".quiz-opt");
      if (!btn || quizState.answered) return;
      quizState.answered = true;

      const q = quizState.questions[quizState.index];
      const isCorrect = btn.dataset.correct === "true";
      const allOpts = document.querySelectorAll(".quiz-opt");

      allOpts.forEach((opt) => {
        opt.disabled = true;
        if (opt.dataset.correct === "true") opt.classList.add("correct");
      });

      const feedbackEl = document.getElementById("quizFeedback");
      if (isCorrect) {
        quizState.correct++;
        feedbackEl.textContent = "آفرین! کاملاً درست بود.";
        feedbackEl.style.color = "var(--success)";
      } else {
        btn.classList.add("wrong");
        const correctOpt = q.options.find((o) => o.isCorrect);
        feedbackEl.textContent = `پاسخ درست: ${correctOpt ? correctOpt.label : q.word.meaning}`;
        feedbackEl.style.color = "var(--danger)";
        if (!quizState.wrongWords.some((w) => w.id === q.word.id)) {
          quizState.wrongWords.push(q.word);
        }
      }

      updateQuizScore();
      const nextBtn = document.getElementById("btnNextQuiz");
      nextBtn.textContent =
        quizState.index + 1 >= quizState.questions.length ? "مشاهده کارنامه ←" : "سوال بعدی ←";
      nextBtn.style.display = "inline-flex";
    });

    document.getElementById("btnNextQuiz").addEventListener("click", () => {
      quizState.index++;
      renderQuizQuestion();
    });

    // Modal Add / Import
    const modal = document.getElementById("wordModal");
    document.getElementById("btnAddWord").addEventListener("click", () => {
      modal.hidden = false;
    });
    document.getElementById("btnCloseModal").addEventListener("click", () => {
      modal.hidden = true;
    });
    modal.addEventListener("click", (e) => {
      if (e.target === modal) modal.hidden = true;
    });

    document.querySelectorAll(".modal-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".modal-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const target = tab.dataset.tab;
        document.getElementById("addWordForm").classList.toggle("active", target === "single");
        document.getElementById("importPanel").classList.toggle("active", target === "import");
      });
    });

    document.getElementById("addWordForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const newEntry = {
        id: "custom-" + Date.now(),
        level: document.getElementById("newLevel").value,
        pos: document.getElementById("newPos").value,
        article: document.getElementById("newArticle").value || null,
        word: document.getElementById("newWord").value.trim(),
        meaning: document.getElementById("newMeaning").value.trim(),
        plural: document.getElementById("newPlural").value.trim() || "-",
        synonyms: document.getElementById("newSynonyms").value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        antonyms: document.getElementById("newAntonyms").value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        example: document.getElementById("newExample").value.trim()
      };

      const custom = loadJSON(STORAGE_KEYS.CUSTOM, []);
      custom.push(newEntry);
      saveJSON(STORAGE_KEYS.CUSTOM, custom);

      initWords();
      ensureDailyDeck(true);
      applyFilters();
      e.target.reset();
      modal.hidden = true;
    });

    document.getElementById("btnImportJson").addEventListener("click", () => {
      const raw = document.getElementById("importJsonArea").value.trim();
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error("JSON must be an array");
        const custom = loadJSON(STORAGE_KEYS.CUSTOM, []);
        parsed.forEach((item, idx) => {
          if (item.word && item.meaning) {
            custom.push({
              id: item.id || `imp-${Date.now()}-${idx}`,
              word: item.word,
              article: item.article || null,
              pos: item.pos || "Nomen",
              level: ["A1", "A2", "B1", "B2"].includes(item.level) ? item.level : "B2",
              meaning: item.meaning,
              plural: item.plural || "-",
              synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
              antonyms: Array.isArray(item.antonyms) ? item.antonyms : [],
              example: item.example || ""
            });
          }
        });
        saveJSON(STORAGE_KEYS.CUSTOM, custom);
        initWords();
        ensureDailyDeck(true);
        applyFilters();
        document.getElementById("importJsonArea").value = "";
        modal.hidden = true;
      } catch (err) {
        alert("فرمت JSON معتبر نیست. لطفاً آرایه‌ای از آبجکت‌ها وارد کنید.");
      }
    });
  }

  // --- Boot ---
  initWords();
  bindEvents();
  applyFilters();
})();
