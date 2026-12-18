/* Talking Santa v3 - kid-friendly fun features.
   Magic buttons (story, naughty-or-nice scanner, joke/riddle, song), tap Santa / tap sky,
   Web Audio sound effects + background music, countdown, lights, falling snow bursts,
   Catch the Falling Gifts mini-game, child's name & age, wishlist, Nice List certificate.
   Everything runs in the browser: Web Audio API, Canvas, localStorage. No paid services. */
(function () {
  "use strict";
  var TS = window.TalkingSanta;
  if (!TS) return;
  var $ = function (id) { return document.getElementById(id); };
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsJSON(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  var LSK = { kid: "talkingSanta.kid", wish: "talkingSanta.wishlist", sfx: "talkingSanta.sfx", music: "talkingSanta.music", asked: "talkingSanta.kidAsked" };

  // ================= child's name & age =================
  var kid = lsJSON(LSK.kid, { name: "", age: "" }) || { name: "", age: "" };
  function kidName() { return (kid.name || "").trim(); }
  function cleanName(n) { return String(n || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 30); }
  function cleanAge(a) { var n = parseInt(a, 10); return (n >= 1 && n <= 17) ? String(n) : ""; }
  function saveKid(name, age) {
    kid = { name: cleanName(name), age: cleanAge(age) };
    lsSet(LSK.kid, JSON.stringify(kid));
    updateKidBadge();
  }
  function updateKidBadge() {
    $("kidBadgeText").textContent = kidName() ? kidName() + (kid.age ? ", " + kid.age : "") : "Add name";
    $("kidBadge").classList.toggle("has-kid", !!kidName());
  }
  TS.setKidInfo(function () {
    if (!kidName() && !kid.age) return "";
    var s = "The child talking to you";
    if (kidName()) s += " is named " + kidName();
    if (kid.age) s += (kidName() ? " and" : "") + " is " + kid.age + " years old";
    s += ". Use the child's name naturally now and then, and keep stories, jokes and words suitable for that age.";
    return s;
  });

  var kidModal = $("kidModal");
  function openKid() {
    $("kidNameInput").value = kidName(); $("kidAgeInput").value = kid.age || "";
    kidModal.classList.remove("hidden");
    setTimeout(function () { try { $("kidNameInput").focus(); } catch (e) {} }, 50);
  }
  function closeKid() { kidModal.classList.add("hidden"); lsSet(LSK.asked, "1"); }
  $("kidBadge").addEventListener("click", openKid);
  $("closeKid").addEventListener("click", closeKid);
  $("kidSkipBtn").addEventListener("click", closeKid);
  kidModal.addEventListener("click", function (e) { if (e.target === kidModal) closeKid(); });
  $("kidForm").addEventListener("submit", function (e) {
    e.preventDefault();
    saveKid($("kidNameInput").value, $("kidAgeInput").value);
    closeKid();
    if (kidName()) {
      unlockAudio();
      say("Ho ho ho! Hello, " + kidName() + "! It's so wonderful to meet you. Tap a magic button, or talk to me!", "en-US", "wave");
    }
  });
  updateKidBadge();

  // ================= audio engine (Web Audio API) =================
  var AC = window.AudioContext || window.webkitAudioContext;
  var ctx = null, master = null, sfxBus = null, musicBus = null, songBus = null;
  var sfxOn = lsGet(LSK.sfx, "1") === "1";
  var musicOn = false; // always starts off; kids turn it on with the music button
  function audio() {
    if (!AC) return null;
    if (!ctx) {
      try {
        ctx = new AC();
        master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
        sfxBus = ctx.createGain(); sfxBus.gain.value = sfxOn ? 1 : 0; sfxBus.connect(master);
        musicBus = ctx.createGain(); musicBus.gain.value = 0; musicBus.connect(master);
        songBus = ctx.createGain(); songBus.gain.value = 0.8; songBus.connect(master);
      } catch (e) { ctx = null; }
    }
    if (ctx && ctx.state === "suspended") { try { ctx.resume(); } catch (e) {} }
    return ctx;
  }
  function unlockAudio() { audio(); }
  ["pointerdown", "keydown", "touchstart"].forEach(function (ev) { window.addEventListener(ev, unlockAudio, { passive: true }); });

  function midi(n) { return 440 * Math.pow(2, (n - 69) / 12); }

  // soft bell / music-box tone
  function bell(freq, t, dur, vol, bus, type) {
    if (!ctx) return;
    bus = bus || sfxBus;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.05);
    if (type !== "triangle") { // gentle overtone for a bell shimmer
      var o2 = ctx.createOscillator(), g2 = ctx.createGain();
      o2.type = "sine"; o2.frequency.value = freq * 2.76;
      g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(vol * 0.18, t + 0.008);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.45);
      o2.connect(g2); g2.connect(bus); o2.start(t); o2.stop(t + dur);
    }
  }
  function noiseBurst(t, dur, vol, freq, q, bus) {
    if (!ctx) return;
    var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource(); src.buffer = buf;
    var f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q || 1;
    var g = ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(bus || sfxBus); src.start(t);
  }
  // sleigh bell "jingle": a cluster of short bright metallic hits
  function jingle(t, n, vol) {
    if (!audio()) return;
    n = n || 5;
    for (var i = 0; i < n; i++) {
      var tt = t + i * rnd(0.035, 0.07);
      noiseBurst(tt, 0.09, (vol || 0.25), rnd(5200, 8200), 6);
      bell(rnd(2400, 3600), tt, 0.12, (vol || 0.25) * 0.35, sfxBus);
    }
  }
  function hooves(t) { // reindeer clip-clop
    if (!audio()) return;
    for (var i = 0; i < 6; i++) {
      var tt = t + Math.floor(i / 2) * 0.34 + (i % 2) * 0.11;
      noiseBurst(tt, 0.05, 0.35, i % 2 ? 1500 : 1100, 3);
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(i % 2 ? 420 : 330, tt); o.frequency.exponentialRampToValueAtTime(160, tt + 0.05);
      g.gain.setValueAtTime(0.25, tt); g.gain.exponentialRampToValueAtTime(0.001, tt + 0.06);
      o.connect(g); g.connect(sfxBus); o.start(tt); o.stop(tt + 0.07);
    }
  }
  function chuckle(t) { // cheerful "ho ho ho" laugh: three descending round tones with a wobble
    if (!audio()) return;
    [196, 185, 165].forEach(function (f, i) {
      var tt = t + i * 0.27;
      var o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
      o.type = "sawtooth"; o.frequency.value = f;
      lfo.frequency.value = 11; lg.gain.value = 9; lfo.connect(lg); lg.connect(o.frequency);
      var flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(0.22, tt + 0.04);
      g.gain.setValueAtTime(0.22, tt + 0.13); g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.23);
      o.connect(flt); flt.connect(g); g.connect(sfxBus);
      o.start(tt); lfo.start(tt); o.stop(tt + 0.25); lfo.stop(tt + 0.25);
    });
  }
  function twinkle(t) {
    if (!audio()) return;
    [84, 88, 91, 96, 100].forEach(function (n, i) { bell(midi(n), t + i * 0.07, 0.5, 0.16); });
  }
  function beep(t, f, d) {
    if (!audio()) return;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "square"; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + (d || 0.08));
    o.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + (d || 0.08) + 0.02);
  }
  function fanfare(t) {
    if (!audio()) return;
    [72, 76, 79, 84].forEach(function (n, i) { bell(midi(n), t + i * 0.11, 0.6, 0.2, sfxBus, "triangle"); });
    bell(midi(88), t + 0.46, 1.1, 0.2, sfxBus, "triangle");
    jingle(t + 0.1, 8, 0.2);
  }
  function pop(t, good) {
    if (!audio()) return;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = good ? "triangle" : "sawtooth";
    o.frequency.setValueAtTime(good ? 520 : 220, t); o.frequency.exponentialRampToValueAtTime(good ? 1100 : 90, t + 0.15);
    g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + 0.2);
    if (good) bell(midi(91), t + 0.02, 0.3, 0.1);
  }
  function now() { return ctx ? ctx.currentTime : 0; }

  var SFX = {
    bells: function () { if (audio()) jingle(now(), 6, 0.25); },
    hooves: function () { if (audio()) hooves(now()); },
    laugh: function () { if (audio()) chuckle(now()); },
    twinkle: function () { if (audio()) twinkle(now()); },
    fanfare: function () { if (audio()) fanfare(now()); }
  };
  function updateSfxBtn() {
    var b = $("sfxBtn");
    b.setAttribute("aria-pressed", sfxOn ? "true" : "false");
    b.classList.toggle("off", !sfxOn);
    b.textContent = sfxOn ? "🔔" : "🔕";
    b.title = sfxOn ? "Sound effects: on" : "Sound effects: off";
  }
  $("sfxBtn").addEventListener("click", function () {
    sfxOn = !sfxOn; lsSet(LSK.sfx, sfxOn ? "1" : "0");
    if (sfxBus) sfxBus.gain.setTargetAtTime(sfxOn ? 1 : 0, now(), 0.02);
    updateSfxBtn();
    if (sfxOn) SFX.bells();
    toast(sfxOn ? "Sound effects on 🔔" : "Sound effects off 🔕");
  });
  updateSfxBtn();

  // sound effects for Santa's actions
  document.addEventListener("santa:action", function (e) {
    var a = e.detail;
    if (a === "wave") SFX.bells();
    else if (a === "laugh") SFX.laugh();
    else if (a === "nod") { if (audio()) { bell(midi(79), now(), 0.4, 0.15); bell(midi(84), now() + 0.15, 0.5, 0.15); } }
    else if (a === "dance") { SFX.bells(); if (audio()) setTimeout(function () { if (audio()) hooves(now()); }, 700); }
  });

  // ================= background music (music-box loop) =================
  // Gentle "Silent Night"-style / Christmas melody in a music box timbre, very low volume.
  var MELODY = [ // [midi note or 0 = rest, beats]
    [67,1],[69,0.5],[67,0.5],[64,2],[67,1],[69,0.5],[67,0.5],[64,2],[74,1],[74,1],[71,2],[72,1],[72,1],[67,2],
    [69,1],[69,1],[72,1.5],[71,0.5],[69,1],[67,1],[69,0.5],[67,0.5],[64,2],[69,1],[69,1],[72,1.5],[71,0.5],[69,1],
    [67,1],[69,0.5],[67,0.5],[64,2],[74,1],[74,1],[77,1.5],[74,0.5],[71,1],[72,3],[76,3],[72,1],[67,1],[64,1],[67,1.5],[65,0.5],[62,1],[60,3]
  ];
  var BEAT = 0.62, musicTimer = null, musicNext = 0, musicIdx = 0, musicPlaying = false;
  function scheduleMusic() {
    if (!ctx || !musicPlaying) return;
    while (musicNext < ctx.currentTime + 0.6) {
      var m = MELODY[musicIdx % MELODY.length];
      if (m[0]) {
        bell(midi(m[0] + 12), musicNext, Math.min(1.8, m[1] * BEAT + 0.6), 0.09, musicBus, "sine");
        if (musicIdx % 3 === 0) bell(midi(m[0] - 12), musicNext, 1.6, 0.05, musicBus, "triangle");
      }
      musicNext += m[1] * BEAT;
      musicIdx++;
    }
  }
  function duckLevel() {
    var st = TS.getState();
    if (!musicOn || song.active) return 0;
    if (st === "listening" || st === "talking" || st === "thinking") return 0.12; // duck
    return 0.55;
  }
  function updateMusic() {
    if (!musicBus || !ctx) return;
    musicBus.gain.setTargetAtTime(duckLevel(), ctx.currentTime, 0.25);
  }
  function startMusic() {
    if (!audio()) return;
    if (!musicPlaying) {
      musicPlaying = true; musicNext = ctx.currentTime + 0.1;
      scheduleMusic();
      musicTimer = setInterval(scheduleMusic, 200);
    }
    updateMusic();
  }
  function stopMusic() {
    musicPlaying = false; clearInterval(musicTimer); musicTimer = null;
    updateMusic();
  }
  function updateMusicBtn() {
    var b = $("musicBtn");
    b.setAttribute("aria-pressed", musicOn ? "true" : "false");
    b.classList.toggle("on", musicOn);
    b.classList.toggle("off", !musicOn);
    b.title = musicOn ? "Background music: on" : "Background music: off";
  }
  $("musicBtn").addEventListener("click", function () {
    musicOn = !musicOn;
    updateMusicBtn();
    if (musicOn) startMusic(); else stopMusic();
    toast(musicOn ? "Background music on 🎵" : "Background music off");
  });
  updateMusicBtn();
  document.addEventListener("santa:state", updateMusic);

  // ================= toast =================
  var toastTimer = null;
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add("hidden"); }, 2200);
  }

  // ================= Santa speaks (helper) =================
  var funToken = 0;
  function speakLang() {
    var s = TS.getSettings();
    return s.lang !== "auto" ? s.lang : "";
  }
  // Show text as Santa's reply and speak it. onDone runs after speaking ends (or is stopped).
  function say(text, lang, action, onDone) {
    var tok = ++funToken;
    TS.stopRecognition();
    TS.stopSpeaking();
    TS.setBusy(true);
    TS.showHeard("");
    TS.showReply(text, false);
    TS.setStatus("Santa is talking...");
    var started = false;
    TS.speak(text, lang || speakLang() || "en-US", function () {
      started = true; TS.setState("talking"); if (action) TS.playAction(action);
    }, function () {
      TS.setState("idle"); TS.setBusy(false);
      if (TS.isHandsFree()) { TS.setStatus("Hands-free ON. Listening..."); TS.scheduleRestart(500); }
      else TS.setStatus(TS.idleStatus());
      if (tok === funToken && onDone) onDone();
    });
  }
  document.addEventListener("santa:stop", function () { funToken++; });

  function targetLangName() {
    var s = TS.getSettings();
    if (s.lang !== "auto") return TS.langName(s.lang);
    return "English (or the language the child last used)";
  }

  // Ask Gemini for a kid feature; fall back to built-in content when no key / error.
  function askOrFallback(prompt, fallback, done) {
    var s = TS.getSettings();
    if (!s.key) { done(fallback(), true); return; }
    TS.stopRecognition(); TS.stopSpeaking();
    TS.setBusy(true);
    TS.setState("thinking"); TS.setStatus("Santa is thinking...");
    TS.callGemini(prompt, null, { noHistory: true, label: "Request", maxTokens: 1024, temperature: 0.95,
      system: "For this request you may reply with up to about 8 short sentences if a story is asked for. Reply in " + targetLangName() + " unless the request says otherwise." })
      .then(function (out) { TS.setBusy(false); done(out, false); })
      .catch(function (err) {
        console.warn("Gemini error (using built-in content):", err && err.message);
        TS.setBusy(false);
        done(fallback(), true);
      });
  }

  // ================= 1. Tell a Story =================
  var STORIES = {
    en: [
      "Once upon a snowy night, {n} found a tiny golden bell under the Christmas tree. When {n} rang it, a little reindeer named Twinkle appeared and said, \"Hop on, {n}! The North Pole needs your help!\" They flew over snowy hills to Santa's workshop, where the elves had lost the star for the biggest Christmas tree. {n} looked everywhere, and finally spotted it shining inside a snowman's hat. {n} climbed up carefully, picked up the star, and placed it on top of the tree. The whole workshop sparkled, and all the elves cheered, \"Hooray for {n}!\" Santa gave {n} a warm hug and a cup of cocoa, and said, \"You are a true Christmas helper.\" Then Twinkle flew {n} safely home, just in time for sweet Christmas dreams.",
      "On Christmas Eve, {n} heard a soft jingle outside the window. It was a baby penguin who had wandered far from the South Pole looking for Santa. \"Can you help me find him?\" asked the penguin. {n} packed warm mittens and a lantern, and together they followed the bright North Star. Along the way they helped a bunny whose carrot was stuck in the snow, and the bunny showed them a secret snowy path. At last they reached Santa's cozy cottage, where Santa laughed, \"Ho ho ho! Welcome, {n}!\" Santa gave the penguin a red scarf, and thanked {n} for being so kind and brave. That night, {n} learned that helping others is the best Christmas gift of all."
    ],
    ta: [
      "ஒரு பனி இரவில், {n} கிறிஸ்துமஸ் மரத்தின் கீழ் ஒரு சிறிய தங்க மணியைக் கண்டார். {n} அதை அடித்ததும், ட்விங்கிள் என்ற சிறிய மான்குட்டி தோன்றி, \"வா {n}! வட துருவத்திற்கு உன் உதவி தேவை!\" என்றது. இருவரும் சாண்டாவின் பட்டறைக்கு பறந்து சென்றார்கள். அங்கே பெரிய மரத்தின் நட்சத்திரம் தொலைந்து போயிருந்தது. {n} எல்லா இடங்களிலும் தேடி, ஒரு பனிமனிதனின் தொப்பியில் அந்த நட்சத்திரத்தைக் கண்டார். {n} அதை மரத்தின் உச்சியில் வைத்தார். எல்லா குட்டி தேவதைகளும் \"{n} வாழ்க!\" என்று மகிழ்ந்தார்கள். சாண்டா {n}-ஐ அரவணைத்து, \"நீ ஒரு உண்மையான கிறிஸ்துமஸ் உதவியாளர்\" என்றார்."
    ],
    hi: [
      "एक बर्फीली रात में, {n} को क्रिसमस ट्री के नीचे एक छोटी सुनहरी घंटी मिली। {n} ने उसे बजाया तो ट्विंकल नाम का एक छोटा हिरन आया और बोला, \"चलो {n}! उत्तरी ध्रुव को तुम्हारी मदद चाहिए!\" दोनों सांता की कार्यशाला पहुँचे, जहाँ सबसे बड़े पेड़ का सितारा खो गया था। {n} ने हर जगह खोजा और आखिरकार उसे एक स्नोमैन की टोपी में चमकते देखा। {n} ने सितारा उठाकर पेड़ के ऊपर लगा दिया। सारे एल्फ खुशी से बोले, \"{n} की जय!\" सांता ने {n} को गले लगाया और कहा, \"तुम सच्चे क्रिसमस सहायक हो।\""
    ]
  };
  function heroName() { return kidName() || "a kind little child"; }
  function fallbackStory() {
    var base = (speakLang() || "en").split("-")[0];
    var list = STORIES[base] || STORIES.en;
    return { reply: pick(list).replace(/\{n\}/g, heroName()), lang: STORIES[base] ? (speakLang() || base) : "en-US", action: "none" };
  }
  function tellStory() {
    if (song.active) stopSong(true);
    var age = kid.age ? " The child is " + kid.age + " years old, so match the words and length to that age." : "";
    var prompt = "Tell a short, magical, gentle Christmas story (about 6 to 8 short sentences) starring " + (kidName() ? "the child named " + kidName() : "a kind little child") + "." + age +
      " Start with a story opening like 'Once upon a time'. End with a warm Christmas message. Use action wave at the end? No: set action to none.";
    askOrFallback(prompt, fallbackStory, function (out) {
      say(out.reply, out.lang || speakLang(), "none", function () { TS.playAction("wave"); });
      TS.playAction("wave");
    });
  }
  ["storyBtn", "scanBtn", "songBtn", "jokeBtn", "gameBtn"].forEach(function (id) {
    $(id).addEventListener("click", function () { pendingRiddle = null; }, true);
  });
  $("storyBtn").addEventListener("click", function () { unlockAudio(); tellStory(); });

  // ================= 3. Joke or Riddle =================
  var JOKES = {
    en: [
      { q: "Why does Santa have three gardens? So he can ho ho ho!", a: "" },
      { q: "What do you call Santa's helpers? Subordinate Clauses!", a: "" },
      { q: "What do elves learn in school? The elf-abet!", a: "" },
      { q: "What do you call an old snowman? Water!", a: "" },
      { q: "What kind of music do elves like best? Wrap music!", a: "" },
      { riddle: true, q: "I am white, I am cold, and I fall from the sky in winter. What am I?", a: "Snow! Well done if you guessed it!" },
      { riddle: true, q: "I have a red nose and I pull Santa's sleigh. Who am I?", a: "Rudolph the Red-Nosed Reindeer! Ho ho ho!" },
      { riddle: true, q: "I am green, I have pointy leaves, and people hang me above a door at Christmas. What am I?", a: "Mistletoe! Lovely guessing!" },
      { riddle: true, q: "I have a big red suit, a white beard, and I say Ho ho ho. Who am I?", a: "It's me, Santa Claus! Ho ho ho!" }
    ],
    ta: [
      { riddle: true, q: "நான் வெள்ளையாகவும் குளிராகவும் இருப்பேன், குளிர்காலத்தில் வானத்தில் இருந்து விழுவேன். நான் யார்?", a: "பனி! சரியாக சொன்னீர்கள் என்றால் அருமை!" },
      { q: "பழைய பனிமனிதனை என்னவென்று அழைப்பார்கள்? தண்ணீர்!", a: "" }
    ],
    hi: [
      { riddle: true, q: "मैं सफेद हूँ, ठंडी हूँ, और सर्दियों में आसमान से गिरती हूँ। मैं कौन हूँ?", a: "बर्फ! अगर आपने सही बताया तो बहुत बढ़िया!" },
      { q: "पुराने स्नोमैन को क्या कहते हैं? पानी!", a: "" }
    ]
  };
  var pendingRiddle = null; // { answer, lang }
  var jokeToggle = 0;
  function fallbackJoke() {
    var base = (speakLang() || "en").split("-")[0];
    var list = JOKES[base] || JOKES.en;
    var wantRiddle = jokeToggle++ % 2 === 1;
    var pool = list.filter(function (j) { return !!j.riddle === wantRiddle; });
    if (!pool.length) pool = list;
    var j = pick(pool);
    var lang = JOKES[base] ? (speakLang() || base) : "en-US";
    if (j.riddle) return { reply: (kidName() ? kidName() + ", here" : "Here") + " is a riddle for you. " + j.q + " Can you guess?", lang: lang, riddle: true, answer: j.a };
    return { reply: (kidName() ? kidName() + ", " : "") + j.q + " Ho ho ho!", lang: lang, riddle: false };
  }
  function tellJoke() {
    if (song.active) stopSong(true);
    pendingRiddle = null;
    var wantRiddle = jokeToggle++ % 2 === 1;
    var prompt = wantRiddle
      ? "Tell the child a short, easy, kid-friendly Christmas riddle, and ask them to guess. Do NOT reveal the answer. Put the answer (with a cheerful comment) in the field \"answer\". Set \"riddle\" to true."
      : "Tell the child a short, funny, kid-friendly Christmas joke, ending with Ho ho ho. Set \"riddle\" to false and \"answer\" to an empty string.";
    var s = TS.getSettings();
    if (!s.key) { deliverJoke(fallbackJoke()); return; }
    TS.stopRecognition(); TS.stopSpeaking(); TS.setBusy(true); TS.setState("thinking"); TS.setStatus("Santa is thinking...");
    TS.callGemini(prompt, null, { noHistory: true, label: "Request", temperature: 1.0,
      system: "Reply in " + targetLangName() + ". For jokes and riddles, respond ONLY with JSON: {\"reply\": string, \"lang\": BCP-47 code, \"action\": \"laugh\" or \"none\", \"riddle\": boolean, \"answer\": string}." })
      .then(function (out) { TS.setBusy(false); deliverJoke({ reply: out.reply, lang: out.lang, riddle: wantRiddle, answer: out.answer || "" , raw: out }); })
      .catch(function (err) { console.warn("Gemini error (using built-in joke):", err && err.message); TS.setBusy(false); deliverJoke(fallbackJoke()); });
  }
  function deliverJoke(j) {
    if (j.riddle) {
      pendingRiddle = { answer: j.answer || "Ho ho ho! What a fun guess!", lang: j.lang || speakLang(), tries: 0 };
      say(j.reply, j.lang || speakLang(), "nod");
      setTimeout(function () { if (pendingRiddle) TS.setStatus("Guess the answer out loud, or type it! 🤔"); }, 100);
    } else {
      say(j.reply, j.lang || speakLang(), "laugh");
    }
  }
  $("jokeBtn").addEventListener("click", function () { unlockAudio(); tellJoke(); });

  // ================= wishlist detection / riddle answers (hook from app.js) =================
  function detectWish(text) {
    var t = text.trim();
    var pats = [
      /\badd\s+(.+?)\s+to\s+(?:my|the|santa'?s)\s+wish\s*list\b/i,
      /\b(?:put|write)\s+(.+?)\s+(?:on|in|to)\s+(?:my|the|santa'?s)\s+wish\s*list\b/i,
      /\bwish\s*list\s*[:\-]\s*(.+)$/i,
      /\bi\s+(?:really\s+)?(?:want|would like|wish for)\s+(?:a|an|some|the)?\s*(.+?)(?:\s+for\s+christmas)?[.!]*$/i,
      /\bi'?d\s+like\s+(?:a|an|some|the)?\s*(.+?)(?:\s+for\s+christmas)?[.!]*$/i
    ];
    for (var i = 0; i < pats.length; i++) {
      var m = t.match(pats[i]);
      if (m && m[1]) {
        var item = m[1].replace(/^(?:a|an|some|the)\s+/i, "").replace(/[.!?,]+$/, "").trim();
        if (i >= 3 && /^(to|you|santa)\b/i.test(item)) return null; // "I want to ..." is not a gift
        if (item && item.length <= 60 && !/\?$/.test(t)) return item;
      }
    }
    return null;
  }

  window.SantaFun = {
    beforeUserText: function (text) {
      if (pendingRiddle && detectWish(text)) pendingRiddle = null;
      if (pendingRiddle) {
        var pr = pendingRiddle;
        if (/^(skip|next|stop|no)$/i.test(text.trim())) { pendingRiddle = null; return false; }
        pr.tries++;
        var ans = pr.answer;
        if (pr.tries >= 2) pendingRiddle = null;
        TS.showHeard(text);
        var reveal = pr.tries >= 2 ? " The answer is: " + ans : " Good try! Want to guess one more time? Or say skip. The answer is: " + ans;
        // Always reveal kindly after a guess so kids are never stuck.
        pendingRiddle = null;
        say("Ho ho ho! " + (/[.!?]$/.test(ans) ? ans : ans + "."), pr.lang, "laugh");
        return true;
      }
      var item = detectWish(text);
      if (item) {
        TS.showHeard(text);
        var added = addWish(item);
        say(added ? "Ho ho ho! I have written " + item + " on your wishlist" + (kidName() ? ", " + kidName() : "") + "! What a lovely wish!"
                  : item + " is already on your wishlist! Anything else you would like?", speakLang() || "en-US", "nod");
        return true;
      }
      return false;
    }
  };

  // ================= 2. Naughty or Nice Scanner =================
  var scanModal = $("scanModal"), scanTimers = [], scanning = false;
  function clearScanTimers() { scanTimers.forEach(clearTimeout); scanTimers = []; }
  function openScan() {
    if (song.active) stopSong(true);
    unlockAudio();
    scanModal.classList.remove("hidden");
    runScan();
  }
  function closeScan() { clearScanTimers(); scanning = false; scanModal.classList.add("hidden"); }
  function runScan() {
    clearScanTimers(); scanning = true;
    var name = kidName() || "my friend";
    var needle = $("needle"), beam = $("scanBeam");
    $("scanName").textContent = "Scanning " + name + "…";
    $("scanResult").textContent = "";
    $("scanResult").className = "scan-result";
    scanModal.classList.add("scanning");
    needle.style.transition = "none"; needle.style.transform = "rotate(-80deg)";
    void needle.offsetWidth;
    needle.style.transition = "";
    TS.setStatus("Santa's Naughty or Nice Scanner is scanning...");
    // suspense: needle swings, beeps
    var swings = [-60, 20, -40, 45, -10, 30, 0];
    swings.forEach(function (deg, i) {
      scanTimers.push(setTimeout(function () {
        needle.style.transform = "rotate(" + deg + "deg)";
        if (audio()) beep(now(), 500 + i * 60, 0.07);
      }, 250 + i * 420));
    });
    scanTimers.push(setTimeout(function () {
      needle.style.transform = "rotate(78deg)";
      scanning = false;
      scanModal.classList.remove("scanning");
      $("scanName").textContent = name === "my friend" ? "Result" : name;
      $("scanResult").textContent = "SUPER NICE! ⭐";
      $("scanResult").className = "scan-result nice";
      SFX.fanfare();
      confetti(160);
      scanTimers.push(setTimeout(function () {
        closeScan();
        say("Ho ho ho! " + (kidName() ? kidName() + ", you" : "You") + " are on my Nice List! Super nice, kind and wonderful! Merry Christmas!", speakLang() || "en-US", "laugh");
      }, 2600));
    }, 250 + swings.length * 420 + 300));
  }
  $("scanBtn").addEventListener("click", openScan);
  $("scanAgainBtn").addEventListener("click", runScan);
  $("scanCloseBtn").addEventListener("click", closeScan);
  $("closeScan").addEventListener("click", closeScan);
  scanModal.addEventListener("click", function (e) { if (e.target === scanModal) closeScan(); });

  // ================= effects canvas: snow bursts, confetti, sparkles =================
  var fx = $("fxCanvas"), fxc = fx.getContext("2d"), parts = [], fxRunning = false;
  function sizeFx() { fx.width = window.innerWidth; fx.height = window.innerHeight; }
  window.addEventListener("resize", sizeFx); sizeFx();
  function fxLoop() {
    fxc.clearRect(0, 0, fx.width, fx.height);
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.vy += p.g; p.x += p.vx; p.y += p.vy; p.life--; p.rot += p.vr;
      if (p.life <= 0 || p.y > fx.height + 20) { parts.splice(i, 1); continue; }
      fxc.save(); fxc.globalAlpha = Math.max(0, Math.min(1, p.life / 40));
      fxc.translate(p.x, p.y); fxc.rotate(p.rot);
      if (p.kind === "snow") {
        fxc.beginPath(); fxc.arc(0, 0, p.r, 0, Math.PI * 2); fxc.fillStyle = "rgba(255,255,255,.9)"; fxc.fill();
      } else if (p.kind === "spark") {
        fxc.fillStyle = p.c; fxc.beginPath();
        for (var k = 0; k < 8; k++) { var rr = k % 2 ? p.r * 0.4 : p.r; var a = k * Math.PI / 4; fxc.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
        fxc.closePath(); fxc.fill();
      } else {
        fxc.fillStyle = p.c; fxc.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
      }
      fxc.restore();
    }
    if (parts.length) requestAnimationFrame(fxLoop); else { fxRunning = false; fxc.clearRect(0, 0, fx.width, fx.height); }
  }
  function startFx() { if (!fxRunning) { fxRunning = true; requestAnimationFrame(fxLoop); } }
  function snowBurst(x, y, n) {
    for (var i = 0; i < (n || 45); i++) {
      var a = rnd(0, Math.PI * 2), sp = rnd(1, 6);
      parts.push({ kind: "snow", x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2, g: 0.06, r: rnd(1.5, 4.5), life: rnd(70, 140), rot: 0, vr: 0 });
    }
    startFx();
  }
  var CONF = ["#f4c542", "#e63946", "#2f9e52", "#ffffff", "#ff8fab", "#5cc8ff", "#ffb347"];
  function confetti(n) {
    var W = fx.width;
    for (var i = 0; i < (n || 120); i++) {
      parts.push({ kind: Math.random() < 0.3 ? "spark" : "conf", x: rnd(0, W), y: rnd(-fx.height * 0.3, 0), vx: rnd(-1.5, 1.5), vy: rnd(1, 4), g: 0.03,
        r: rnd(4, 9), life: rnd(120, 220), rot: rnd(0, 6), vr: rnd(-0.2, 0.2), c: pick(CONF) });
    }
    startFx();
  }
  function sparkleAt(x, y, n) {
    for (var i = 0; i < (n || 18); i++) {
      var a = rnd(0, Math.PI * 2), sp = rnd(1, 4);
      parts.push({ kind: "spark", x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.02, r: rnd(4, 9), life: rnd(30, 60), rot: rnd(0, 6), vr: 0.1, c: pick(["#fff3b0", "#f4c542", "#ffffff"]) });
    }
    startFx();
  }

  // ================= tap Santa's belly / tap the sky =================
  var santaWrap = $("santaWrap"), santaMedia = $("santaMedia");
  var lastBelly = 0;
  function bellyGiggle(x, y) {
    var t = Date.now(); if (t - lastBelly < 900) return; lastBelly = t;
    unlockAudio();
    santaMedia.classList.remove("jiggle"); void santaMedia.offsetWidth; santaMedia.classList.add("jiggle");
    setTimeout(function () { santaMedia.classList.remove("jiggle"); }, 1200);
    TS.playAction("laugh");
    SFX.laugh(); setTimeout(function () { SFX.bells(); }, 500);
    sparkleAt(x, y, 14);
    var bubble = $("bellyBubble");
    if (!bubble) { bubble = document.createElement("span"); bubble.id = "bellyBubble"; bubble.className = "belly-bubble"; santaMedia.appendChild(bubble); }
    bubble.textContent = pick(["Ho ho ho!", "Hee hee!", "Ho ho ho! That tickles!"]);
    bubble.classList.remove("show"); void bubble.offsetWidth; bubble.classList.add("show");
  }
  // Replace "tap Santa to talk" behaviour: belly tap = giggle; other taps on Santa still talk.
  santaWrap.addEventListener("click", function (e) {
    var r = santaMedia.getBoundingClientRect();
    var inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) return; // taps on empty stage area are handled as sky taps below
    var ry = (e.clientY - r.top) / r.height, rx = (e.clientX - r.left) / r.width;
    if (ry > 0.45 && ry < 0.92 && rx > 0.15 && rx < 0.85) {
      e.stopImmediatePropagation(); e.preventDefault();
      bellyGiggle(e.clientX, e.clientY);
    }
  }, true);
  santaWrap.title = "Tap Santa's belly to tickle him, or tap his face to talk";
  // sky / background taps -> extra snow
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!(t === document.body || t.classList.contains("stage") || t === santaWrap || t.classList.contains("topbar") || t.classList.contains("lights"))) return;
    if (t === santaWrap) {
      var r = santaMedia.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
    }
    snowBurst(e.clientX, e.clientY, 50);
    if (audio() && Math.random() < 0.5) twinkle(now());
  });

  // ================= twinkling lights =================
  (function lights() {
    var box = $("lights"), n = Math.max(12, Math.round(window.innerWidth / 48));
    var cols = ["#ff4d5a", "#f4c542", "#4cd97b", "#5cc8ff", "#ff9f43", "#ff7ad9"];
    for (var i = 0; i < n; i++) {
      var b = document.createElement("i");
      b.style.setProperty("--c", cols[i % cols.length]);
      b.style.animationDelay = (i % 5) * 0.35 + "s";
      box.appendChild(b);
    }
  })();

  // ================= Christmas countdown =================
  function updateCountdown() {
    var nowD = new Date();
    var y = nowD.getFullYear();
    var xmas = new Date(y, 11, 25, 0, 0, 0);
    var el = $("cdText"), box = $("countdown");
    if (nowD.getMonth() === 11 && nowD.getDate() === 25) {
      el.textContent = "Merry Christmas! 🎅"; box.classList.add("xmas"); return;
    }
    if (nowD > xmas) xmas = new Date(y + 1, 11, 25, 0, 0, 0);
    box.classList.remove("xmas");
    var s = Math.max(0, Math.floor((xmas - nowD) / 1000));
    var d = Math.floor(s / 86400); s -= d * 86400;
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    function p(v) { return (v < 10 ? "0" : "") + v; }
    el.innerHTML = "<b>" + d + "</b>d <b>" + p(h) + "</b>h <b>" + p(m) + "</b>m <b>" + p(s) + "</b>s";
    box.setAttribute("aria-label", d + " days until Christmas");
  }
  updateCountdown(); setInterval(updateCountdown, 1000);

  // ================= 4. Sing a Song =================
  // notes: [midi or 0, beats]; lyrics aligned per note ("" = continue)
  var SONGS = [
    { title: "Jingle Bells", tempo: 0.36, notes: [
      [64,.5,"Jin-"],[64,.5,"gle "],[64,1,"bells, "],[64,.5,"jin-"],[64,.5,"gle "],[64,1,"bells, "],[64,.5,"jin-"],[64,.5,"gle "],[67,.5,"all "],[60,.75,"the "],[62,.25,"way! "],[64,2,"Oh, "],
      [65,.5,"what "],[65,.5,"fun "],[65,.75,"it "],[65,.25,"is "],[65,.5,"to "],[64,.5,"ride "],[64,.5,"in "],[64,.5,"a "],[64,.5,"one-horse "],[64,.5,"o-"],[62,.5,"pen "],[62,.5,"sleigh! "],[62,.5,"Hey! "],[64,.5,""],[62,1,""],[67,1,""],
      [64,.5,"Jin-"],[64,.5,"gle "],[64,1,"bells, "],[64,.5,"jin-"],[64,.5,"gle "],[64,1,"bells, "],[64,.5,"jin-"],[64,.5,"gle "],[67,.5,"all "],[60,.75,"the "],[62,.25,"way! "],[64,2,"Oh, "],
      [65,.5,"what "],[65,.5,"fun "],[65,.75,"it "],[65,.25,"is "],[65,.5,"to "],[64,.5,"ride "],[64,.5,"in "],[64,.5,"a "],[64,.5,"one-horse "],[67,.5,"o-"],[67,.5,"pen "],[65,.5,"sleigh! "],[62,.5,""],[60,2,"Yeah!"]
    ] },
    { title: "We Wish You a Merry Christmas", tempo: 0.4, notes: [
      [67,1,"We "],[72,1,"wish "],[72,.5,"you "],[74,.5,"a "],[72,.5,"mer-"],[71,.5,"ry "],[69,1,"Christ-"],[69,1,"mas, "],
      [69,1,"we "],[74,1,"wish "],[74,.5,"you "],[76,.5,"a "],[74,.5,"mer-"],[72,.5,"ry "],[71,1,"Christ-"],[67,1,"mas, "],
      [67,1,"we "],[76,1,"wish "],[76,.5,"you "],[77,.5,"a "],[76,.5,"mer-"],[74,.5,"ry "],[72,1,"Christ-"],[69,1,"mas, "],
      [67,.5,"and "],[67,.5,"a "],[69,1,"hap-"],[74,1,"py "],[71,1,"New "],[72,2,"Year!"]
    ] }
  ];
  var song = { active: false, idx: 0, timer: null, endTimer: null, nodes: [] };
  function songNote(freq, t, dur) {
    var o = ctx.createOscillator(), g = ctx.createGain(), o2 = ctx.createOscillator(), g2 = ctx.createGain();
    o.type = "triangle"; o.frequency.value = freq;
    o2.type = "sine"; o2.frequency.value = freq * 2;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(0.05, t + 0.02); g2.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.7);
    o.connect(g); g.connect(songBus); o2.connect(g2); g2.connect(songBus);
    o.start(t); o.stop(t + dur + 0.05); o2.start(t); o2.stop(t + dur + 0.05);
    song.nodes.push(o, o2);
  }
  function songBellHit(t) {
    noiseBurst(t, 0.07, 0.12, 6500, 6, songBus);
  }
  function playSong(i) {
    if (!audio()) { toast("Sorry, this browser can't play sounds."); return; }
    stopSong(true);
    TS.stopRecognition(); TS.stopSpeaking();
    var s = SONGS[i % SONGS.length];
    song.active = true; song.idx = i % SONGS.length;
    $("songBar").classList.remove("hidden");
    $("songTitle").textContent = "🎶 " + s.title;
    $("songLyrics").textContent = "";
    santaWrap.classList.add("singing");
    TS.setState("talking");
    TS.setStatus("Santa is singing " + s.title + "! 🎶");
    updateMusic();
    var t0 = ctx.currentTime + 0.15, t = t0, lyricAt = [];
    var line = "";
    s.notes.forEach(function (n, k) {
      var dur = n[1] * s.tempo;
      if (n[0]) songNote(midi(n[0]), t, dur * 0.92);
      if (k % 2 === 0) songBellHit(t);
      if (n[2]) lyricAt.push({ at: (t - t0) * 1000, text: n[2] });
      t += dur;
    });
    jingle(t0, 4, 0.15);
    var total = (t - t0) * 1000;
    lyricAt.forEach(function (l) {
      song.timer = song.timer || [];
      song.timer.push(setTimeout(function () {
        line += l.text;
        var words = line.split(" ");
        if (words.length > 9) line = words.slice(-8).join(" ");
        $("songLyrics").textContent = line;
        if (!santaMedia.classList.contains("beat")) { santaMedia.classList.add("beat"); setTimeout(function () { santaMedia.classList.remove("beat"); }, 160); }
      }, l.at));
    });
    song.endTimer = setTimeout(function () {
      stopSong(false);
      say("Ho ho ho! Did you like my song? Merry Christmas" + (kidName() ? ", " + kidName() : "") + "!", speakLang() || "en-US", "wave");
    }, total + 600);
  }
  function stopSong(silent) {
    if (!song.active) return;
    song.active = false;
    (song.timer || []).forEach(clearTimeout); song.timer = null;
    clearTimeout(song.endTimer);
    song.nodes.forEach(function (o) { try { o.stop(); } catch (e) {} }); song.nodes = [];
    santaWrap.classList.remove("singing");
    $("songBar").classList.add("hidden");
    if (TS.getState() === "talking") TS.setState("idle");
    if (!TS.isBusy()) TS.setStatus(TS.idleStatus());
    updateMusic();
  }
  $("songBtn").addEventListener("click", function () {
    unlockAudio();
    if (song.active) { playSong(song.idx + 1); return; } // tap again = next song
    playSong(song.idx);
  });
  $("songSwitchBtn").addEventListener("click", function () { playSong(song.idx + 1); });
  $("songStopBtn").addEventListener("click", function () { stopSong(true); });
  document.addEventListener("santa:stop", function () { stopSong(true); });
  // starting any conversation stops the song
  ["micBtn", "handsFreeBtn"].forEach(function (id) { $(id).addEventListener("click", function () { stopSong(true); }, true); });
  $("typeForm").addEventListener("submit", function () { stopSong(true); }, true);

  var typeForm = $("typeForm");

  // ================= Wishlist =================
  var wish = lsJSON(LSK.wish, []) || [];
  if (!Array.isArray(wish)) wish = [];
  var QUICK = ["🚲 Bicycle", "🧸 Teddy bear", "🎨 Art set", "📚 Story books", "⚽ Football", "🧩 Puzzle", "🚂 Toy train", "🍫 Chocolates", "🪁 Kite", "🐶 Puppy"];
  function saveWish() { lsSet(LSK.wish, JSON.stringify(wish)); }
  function addWish(item) {
    item = String(item || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!item) return false;
    if (wish.some(function (w) { return w.toLowerCase() === item.toLowerCase(); })) { renderWish(); return false; }
    wish.push(item); saveWish(); renderWish();
    return true;
  }
  function renderWish() {
    var ul = $("wishList"); ul.innerHTML = "";
    wish.forEach(function (w, i) {
      var li = document.createElement("li");
      var s = document.createElement("span"); s.textContent = "🎁 " + w;
      var b = document.createElement("button"); b.className = "wish-del"; b.textContent = "✕"; b.title = "Remove"; b.setAttribute("aria-label", "Remove " + w);
      b.addEventListener("click", function () { wish.splice(i, 1); saveWish(); renderWish(); SFX.bells(); });
      li.appendChild(s); li.appendChild(b); ul.appendChild(li);
    });
    $("wishEmpty").style.display = wish.length ? "none" : "";
    $("wishOwner").textContent = kidName() ? kidName() + "'s" : "Santa's";
  }
  (function quick() {
    var box = $("wishQuick");
    QUICK.forEach(function (q) {
      var b = document.createElement("button"); b.type = "button"; b.className = "quick-chip"; b.textContent = q;
      b.addEventListener("click", function () { addWish(q.replace(/^\S+\s/, "")); SFX.twinkle(); });
      box.appendChild(b);
    });
  })();
  function wishText() {
    return (kidName() ? kidName() + "'s" : "My") + " Christmas Wishlist 🎄\n" + wish.map(function (w, i) { return (i + 1) + ". " + w; }).join("\n") + "\n\nDear Santa, thank you! 🎅";
  }
  function wishMsg(t) { $("wishMsg").textContent = t; }
  $("wishBtn").addEventListener("click", function () { renderWish(); wishMsg(""); $("wishModal").classList.remove("hidden"); });
  function closeWish() { $("wishModal").classList.add("hidden"); }
  $("wishCloseBtn").addEventListener("click", closeWish); $("closeWish").addEventListener("click", closeWish);
  $("wishModal").addEventListener("click", function (e) { if (e.target === $("wishModal")) closeWish(); });
  $("wishForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var v = $("wishInput").value;
    if (addWish(v)) { SFX.twinkle(); wishMsg("Added! 🎁"); } else if (v.trim()) wishMsg("That's already on the list.");
    $("wishInput").value = "";
  });
  $("wishCopyBtn").addEventListener("click", function () {
    var txt = wishText();
    if (navigator.share) { navigator.share({ title: "Christmas Wishlist", text: txt }).then(function () { wishMsg("Shared!"); }, function () {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { wishMsg("Copied! Paste it to share with your parents. 📋"); }, function () { fallbackCopy(txt); });
    else fallbackCopy(txt);
  });
  function fallbackCopy(txt) {
    var ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); wishMsg("Copied! 📋"); } catch (e) { wishMsg("Please copy the list by hand."); }
    document.body.removeChild(ta);
  }
  function download(url, name) { var a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { document.body.removeChild(a); }, 100); }
  $("wishTxtBtn").addEventListener("click", function () {
    var blob = new Blob([wishText()], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob); download(url, "christmas-wishlist.txt"); setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    wishMsg("Wishlist text file downloaded.");
  });
  $("wishImgBtn").addEventListener("click", function () {
    var c = document.createElement("canvas"); c.width = 1000; c.height = Math.max(700, 330 + wish.length * 62);
    var g = c.getContext("2d");
    var grd = g.createLinearGradient(0, 0, 0, c.height); grd.addColorStop(0, "#fff4d6"); grd.addColorStop(1, "#f3dcae");
    g.fillStyle = grd; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = "#b8862b"; g.lineWidth = 14; g.strokeRect(24, 24, c.width - 48, c.height - 48);
    g.fillStyle = "#8f141c"; g.textAlign = "center"; g.font = "bold 64px Georgia, serif";
    g.fillText((kidName() ? kidName() + "'s" : "My") + " Christmas Wishlist", c.width / 2, 140);
    g.font = "44px 'Segoe UI Emoji', sans-serif"; g.fillText("🎄 🎅 🎁", c.width / 2, 205);
    g.textAlign = "left"; g.fillStyle = "#3b2a12"; g.font = "40px Georgia, serif";
    if (!wish.length) g.fillText("(no gifts yet)", 120, 300);
    wish.forEach(function (w, i) { g.fillText((i + 1) + ".  " + w, 120, 300 + i * 62); });
    g.textAlign = "center"; g.font = "italic 34px Georgia, serif"; g.fillStyle = "#6b4a1b";
    g.fillText("Dear Santa, thank you! ❄", c.width / 2, c.height - 60);
    download(c.toDataURL("image/png"), "christmas-wishlist.png");
    wishMsg("Wishlist picture downloaded. 🖼");
  });

  // ================= Nice List Certificate =================
  function drawHolly(g, x, y, s, flip) {
    g.save(); g.translate(x, y); g.scale(flip ? -s : s, s);
    g.fillStyle = "#1f7a3a";
    [[-18, 0, -0.5], [18, 0, 0.5], [0, -16, 0]].forEach(function (l) {
      g.save(); g.translate(l[0], l[1]); g.rotate(l[2]); g.beginPath(); g.ellipse(0, 0, 12, 26, 0, 0, Math.PI * 2); g.fill(); g.restore();
    });
    g.fillStyle = "#c8202c";
    [[-6, 8], [6, 8], [0, 16]].forEach(function (b) { g.beginPath(); g.arc(b[0], b[1], 6, 0, Math.PI * 2); g.fill(); });
    g.restore();
  }
  function drawCertificate() {
    var c = $("certCanvas"), g = c.getContext("2d"), W = c.width, H = c.height;
    var bg = g.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, W * 0.7);
    bg.addColorStop(0, "#fffdf5"); bg.addColorStop(1, "#f6e7c1");
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // borders
    g.strokeStyle = "#1f6b3a"; g.lineWidth = 34; g.strokeRect(30, 30, W - 60, H - 60);
    g.strokeStyle = "#d4a52a"; g.lineWidth = 8; g.strokeRect(62, 62, W - 124, H - 124);
    g.strokeStyle = "#8f141c"; g.lineWidth = 3; g.setLineDash([14, 10]); g.strokeRect(84, 84, W - 168, H - 168); g.setLineDash([]);
    // candy-cane stripes on outer border corners accents
    drawHolly(g, 120, 120, 1.6); drawHolly(g, W - 120, 120, 1.6, true); drawHolly(g, 120, H - 120, 1.6); drawHolly(g, W - 120, H - 120, 1.6, true);
    // snowflakes
    g.fillStyle = "rgba(120,170,220,.35)"; g.font = "40px serif";
    [[230, 180], [W - 230, 180], [200, H / 2], [W - 200, H / 2], [300, H - 200], [W - 300, H - 200]].forEach(function (p) { g.fillText("❄", p[0], p[1]); });

    g.textAlign = "center";
    g.fillStyle = "#8f141c"; g.font = "bold 40px Georgia, serif";
    g.fillText("★  OFFICIAL NORTH POLE  ★", W / 2, 175);
    g.fillStyle = "#1f4d2e"; g.font = "bold 92px Georgia, serif";
    g.fillText("Nice List Certificate", W / 2, 280);
    g.fillStyle = "#5a4520"; g.font = "italic 38px Georgia, serif";
    g.fillText("This certifies that", W / 2, 370);

    var name = kidName() || "My Friend";
    g.fillStyle = "#8f141c";
    var size = 110; g.font = "bold " + size + "px 'Brush Script MT', 'Segoe Script', 'Comic Sans MS', cursive";
    while (g.measureText(name).width > W - 420 && size > 40) { size -= 4; g.font = "bold " + size + "px 'Brush Script MT', 'Segoe Script', 'Comic Sans MS', cursive"; }
    g.fillText(name, W / 2, 490);
    g.strokeStyle = "#d4a52a"; g.lineWidth = 4; g.beginPath(); g.moveTo(W / 2 - 360, 520); g.lineTo(W / 2 + 360, 520); g.stroke();

    g.fillStyle = "#2b3a2b"; g.font = "36px Georgia, serif";
    g.fillText("is officially on Santa's Nice List for being kind,", W / 2, 585);
    g.fillText("caring, helpful and wonderfully good all year long!", W / 2, 632);

    var d = new Date();
    var dateStr = d.getDate() + " " + ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getMonth()] + " " + d.getFullYear();
    g.fillStyle = "#5a4520"; g.font = "32px Georgia, serif";
    g.fillText("Awarded on " + dateStr + "  •  The North Pole", W / 2, 700);

    // gold wax seal
    var sx = W / 2 - 330, sy = H - 250;
    g.save(); g.translate(sx, sy);
    g.beginPath();
    for (var i = 0; i < 28; i++) { var a = i * Math.PI / 14, r = i % 2 ? 92 : 106; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    g.closePath();
    var gold = g.createRadialGradient(-20, -20, 10, 0, 0, 106); gold.addColorStop(0, "#fff1a8"); gold.addColorStop(0.6, "#e0b53a"); gold.addColorStop(1, "#a87a12");
    g.fillStyle = gold; g.fill(); g.strokeStyle = "#8a6410"; g.lineWidth = 3; g.stroke();
    g.fillStyle = "#6b4a08"; g.textAlign = "center";
    g.font = "bold 22px Georgia, serif"; g.fillText("OFFICIAL", 0, -34);
    g.font = "bold 26px Georgia, serif"; g.fillText("NORTH POLE", 0, 0);
    g.font = "bold 24px Georgia, serif"; g.fillText("NICE LIST", 0, 32);
    g.font = "22px serif"; g.fillText("★ ★ ★", 0, 60);
    g.restore();

    // Santa signature
    g.textAlign = "center";
    g.fillStyle = "#1b2a5c"; g.font = "italic bold 70px 'Brush Script MT', 'Segoe Script', 'Lucida Handwriting', cursive";
    g.fillText("Santa Claus", W / 2 + 300, H - 250);
    g.strokeStyle = "#5a4520"; g.lineWidth = 2; g.beginPath(); g.moveTo(W / 2 + 110, H - 225); g.lineTo(W / 2 + 500, H - 225); g.stroke();
    g.fillStyle = "#5a4520"; g.font = "26px Georgia, serif"; g.fillText("Santa Claus, The North Pole", W / 2 + 300, H - 190);
    g.font = "54px 'Segoe UI Emoji', sans-serif"; g.fillText("🎅", W / 2, H - 225);
    return c;
  }
  $("certBtn").addEventListener("click", function () {
    if (!kidName()) toast("Tip: add your name with the 🧒 button so it's on the certificate!");
    drawCertificate(); SFX.fanfare();
    $("certModal").classList.remove("hidden");
  });
  function closeCert() { $("certModal").classList.add("hidden"); }
  $("certCloseBtn").addEventListener("click", closeCert); $("closeCert").addEventListener("click", closeCert);
  $("certModal").addEventListener("click", function (e) { if (e.target === $("certModal")) closeCert(); });
  $("certDownloadBtn").addEventListener("click", function () {
    var c = drawCertificate();
    var fname = "nice-list-certificate" + (kidName() ? "-" + kidName().replace(/[^\w-]+/g, "_") : "") + ".png";
    if (c.toBlob) c.toBlob(function (b) { var u = URL.createObjectURL(b); download(u, fname); setTimeout(function () { URL.revokeObjectURL(u); }, 3000); }, "image/png");
    else download(c.toDataURL("image/png"), fname);
  });

  // ================= Mini game: Catch the Falling Gifts =================
  var gameOverlay = $("gameOverlay"), gc = $("gameCanvas"), gg = gc.getContext("2d");
  var G = { running: false, score: 0, lives: 3, time: 40, items: [], sleighX: 300, keys: {}, spawnT: 0, last: 0, raf: 0, cheerT: 0, duration: 40 };
  var KINDS = [
    { e: "🎁", good: true, pts: 10, w: 4 }, { e: "🍬", good: true, pts: 5, w: 3 }, { e: "⭐", good: true, pts: 15, w: 1 },
    { e: "❄️", good: false, w: 2 }, { e: "⚫", good: false, w: 1.5 }
  ];
  function pickKind() {
    var tot = KINDS.reduce(function (a, k) { return a + k.w; }, 0), r = Math.random() * tot;
    for (var i = 0; i < KINDS.length; i++) { r -= KINDS[i].w; if (r <= 0) return KINDS[i]; }
    return KINDS[0];
  }
  function gameHud() {
    $("gameScore").textContent = G.score;
    $("gameTime").textContent = Math.ceil(G.time);
    $("gameLives").textContent = G.lives > 0 ? new Array(G.lives + 1).join("❤️") : "💔";
  }
  function openGame() {
    if (song.active) stopSong(true);
    TS.stopRecognition();
    unlockAudio();
    gameOverlay.classList.remove("hidden");
    G.running = false;
    $("gamePanelTitle").textContent = "🎁 Catch the Falling Gifts!";
    $("gamePanelText").textContent = "Move the sleigh with your finger, mouse or arrow keys. Catch gifts and candy canes, dodge snowballs and coal! You have 40 seconds and 3 lives.";
    $("gameStartBtn").textContent = "▶ Start";
    $("gameStart").classList.remove("hidden");
    G.score = 0; G.lives = 3; G.time = G.duration; G.items = []; gameHud();
    drawGame();
  }
  function closeGame() {
    G.running = false; cancelAnimationFrame(G.raf);
    gameOverlay.classList.add("hidden");
  }
  function startGame() {
    G.running = true; G.score = 0; G.lives = 3; G.time = G.duration; G.items = []; G.spawnT = 0; G.cheerT = 0;
    G.sleighX = gc.width / 2; G.last = performance.now();
    $("gameStart").classList.add("hidden");
    gameHud(); SFX.bells();
    cancelAnimationFrame(G.raf);
    G.raf = requestAnimationFrame(gameLoop);
  }
  function endGame(reason) {
    G.running = false;
    var s = G.score;
    var msg = s >= 150 ? "Wow! Amazing catching, " : s >= 60 ? "Great job, " : "Good try, ";
    $("gamePanelTitle").textContent = reason === "lives" ? "Oh no, out of lives!" : "⏰ Time's up!";
    $("gamePanelText").textContent = "Your score: " + s + " points. " + msg + (kidName() || "my friend") + "! Ho ho ho! 🎅";
    $("gameStartBtn").textContent = "↻ Play again";
    $("gameStart").classList.remove("hidden");
    SFX.fanfare(); confetti(120);
    TS.showReply(msg + (kidName() || "my friend") + "! You scored " + s + " points in Catch the Falling Gifts! Ho ho ho!", false);
  }
  function gameLoop(t) {
    if (!G.running) return;
    var dt = Math.min(0.05, (t - G.last) / 1000); G.last = t;
    G.time -= dt;
    if (G.keys.left) G.sleighX -= 520 * dt;
    if (G.keys.right) G.sleighX += 520 * dt;
    G.sleighX = Math.max(60, Math.min(gc.width - 60, G.sleighX));
    G.spawnT -= dt;
    if (G.spawnT <= 0) {
      var k = pickKind();
      G.items.push({ k: k, x: rnd(40, gc.width - 40), y: -40, v: rnd(180, 300) + (G.duration - G.time) * 4, r: rnd(-1, 1) });
      G.spawnT = rnd(0.35, 0.7) - Math.min(0.25, (G.duration - G.time) * 0.006);
    }
    var sleighY = gc.height - 90;
    for (var i = G.items.length - 1; i >= 0; i--) {
      var it = G.items[i]; it.y += it.v * dt;
      if (it.y > sleighY - 30 && it.y < sleighY + 40 && Math.abs(it.x - G.sleighX) < 75) {
        G.items.splice(i, 1);
        if (it.k.good) { G.score += it.k.pts; if (audio()) pop(now(), true); G.cheerT++; if (G.cheerT % 5 === 0) toast(pick(["Ho ho ho! Great catch!", "Wonderful!", "You're a star! ⭐", "Keep going!"])); }
        else { G.lives--; if (audio()) pop(now(), false); toast(it.k.e === "⚫" ? "Oops, coal! ⚫" : "Brrr, a snowball! ❄️"); }
        gameHud();
        continue;
      }
      if (it.y > gc.height + 40) G.items.splice(i, 1);
    }
    drawGame();
    if (G.lives <= 0) { endGame("lives"); return; }
    if (G.time <= 0) { G.time = 0; gameHud(); endGame("time"); return; }
    gameHud();
    G.raf = requestAnimationFrame(gameLoop);
  }
  function drawGame() {
    var W = gc.width, H = gc.height;
    var sky = gg.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, "#0b1a3a"); sky.addColorStop(1, "#274a86");
    gg.fillStyle = sky; gg.fillRect(0, 0, W, H);
    gg.fillStyle = "#e9f2ff"; gg.beginPath(); gg.ellipse(W / 2, H + 60, W * 0.8, 150, 0, 0, Math.PI * 2); gg.fill();
    gg.font = "46px 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif"; gg.textAlign = "center"; gg.textBaseline = "middle";
    G.items.forEach(function (it) { gg.save(); gg.translate(it.x, it.y); gg.rotate(it.r * 0.3); gg.fillText(it.k.e, 0, 0); gg.restore(); });
    // sleigh / sack
    var sy = H - 90;
    gg.fillStyle = "#8f141c"; gg.beginPath();
    gg.moveTo(G.sleighX - 70, sy - 20); gg.lineTo(G.sleighX + 70, sy - 20); gg.quadraticCurveTo(G.sleighX + 80, sy + 30, G.sleighX + 40, sy + 30);
    gg.lineTo(G.sleighX - 50, sy + 30); gg.quadraticCurveTo(G.sleighX - 90, sy + 20, G.sleighX - 70, sy - 20); gg.fill();
    gg.strokeStyle = "#f4c542"; gg.lineWidth = 5; gg.stroke();
    gg.strokeStyle = "#d9d9d9"; gg.lineWidth = 4; gg.beginPath(); gg.moveTo(G.sleighX - 80, sy + 40); gg.lineTo(G.sleighX + 85, sy + 40); gg.stroke();
    gg.font = "40px 'Segoe UI Emoji', sans-serif"; gg.fillText("🎅", G.sleighX, sy - 5);
  }
  function pointerToGame(e) {
    var r = gc.getBoundingClientRect();
    G.sleighX = (e.clientX - r.left) / r.width * gc.width;
  }
  var dragging = false;
  gc.addEventListener("pointerdown", function (e) { dragging = true; pointerToGame(e); try { gc.setPointerCapture(e.pointerId); } catch (x) {} });
  gc.addEventListener("pointermove", function (e) { if (dragging || e.pointerType === "mouse") pointerToGame(e); });
  gc.addEventListener("pointerup", function () { dragging = false; });
  gc.addEventListener("pointercancel", function () { dragging = false; });
  window.addEventListener("keydown", function (e) {
    if (gameOverlay.classList.contains("hidden")) return;
    if (e.key === "ArrowLeft") { G.keys.left = true; e.preventDefault(); }
    if (e.key === "ArrowRight") { G.keys.right = true; e.preventDefault(); }
    if (e.key === "Escape") closeGame();
  });
  window.addEventListener("keyup", function (e) { if (e.key === "ArrowLeft") G.keys.left = false; if (e.key === "ArrowRight") G.keys.right = false; });
  $("gameBtn").addEventListener("click", openGame);
  $("gameStartBtn").addEventListener("click", startGame);
  $("gameCloseBtn").addEventListener("click", closeGame);

  // ================= settings: kid fields =================
  $("settingsBtn").addEventListener("click", function () {
    $("kidNameSettings").value = kidName(); $("kidAgeSettings").value = kid.age || "";
  });
  $("saveSettingsBtn").addEventListener("click", function () {
    saveKid($("kidNameSettings").value, $("kidAgeSettings").value);
  });

  // Escape closes v3 overlays
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    closeKid(); closeScan(); closeWish(); closeCert();
  });

  // first visit: ask who is talking (after the settings prompt has had its turn)
  if (!kidName() && !lsGet(LSK.asked, "")) {
    setTimeout(function () {
      var sm = $("settingsModal");
      if (sm && !sm.classList.contains("hidden")) return; // don't stack on Settings; badge is there
      openKid();
    }, 1600);
  }

  // expose for testing
  window.SantaFunTest = {
    SFX: SFX, song: song, playSong: playSong, stopSong: stopSong, G: G, drawCertificate: drawCertificate,
    addWish: addWish, getWish: function () { return wish.slice(); }, detectWish: detectWish, getKid: function () { return kid; },
    snowBurst: snowBurst, confetti: confetti, parts: function () { return parts.length; }, audioState: function () { return ctx ? ctx.state : "none"; },
    music: function () { return { on: musicOn, playing: musicPlaying, gain: musicBus ? musicBus.gain.value : null }; },
    sfxOn: function () { return sfxOn; }, pendingRiddle: function () { return pendingRiddle; }, SONGS: SONGS
  };
})();
