/* Talking Santa - plain JS, no build step, no paid services.
   Speech -> text : Chrome Web Speech API (SpeechRecognition)
   Brain          : Google Gemini API (free tier), called from the browser with the user's own key
   Text -> speech : browser speechSynthesis
   The API key is stored only in this browser's localStorage. */
(function () {
  "use strict";

  var LS = {
    key: "talkingSanta.geminiKey",
    lang: "talkingSanta.lang",
    model: "talkingSanta.model",
    voice: "talkingSanta.voiceOn",
    pitch: "talkingSanta.pitch"
  };
  // Tried in order. If one is retired, busy or out of quota, the next is used automatically.
  var MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.8-flash",
    "gemini-flash-latest",
    "gemini-3.5-flash"
  ];
  var API_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
  var ACTIONS = ["wave", "laugh", "nod", "dance", "none"];
  var ACTION_MS = { wave: 2500, laugh: 2700, nod: 1900, dance: 3400 };
  var BT = String.fromCharCode(96);

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  var settings = {
    key: lsGet(LS.key, ""),
    lang: lsGet(LS.lang, "auto"),
    model: lsGet(LS.model, MODELS[0]),
    voiceOn: lsGet(LS.voice, "1") === "1",
    pitch: parseFloat(lsGet(LS.pitch, "0.6")) || 0.6
  };
  if (MODELS.indexOf(settings.model) === -1) settings.model = MODELS[0];

  var $ = function (id) { return document.getElementById(id); };
  var santaWrap = $("santaWrap"), statusEl = $("status"), heardEl = $("heard"), replyEl = $("replyText");
  var micBtn = $("micBtn"), stopBtn = $("stopBtn"), langSelect = $("langSelect");
  var typeForm = $("typeForm"), typeInput = $("typeInput");

  // ---------- snow ----------
  (function snow() {
    var c = $("snow"), ctx = c.getContext("2d"), flakes = [], W, H;
    function resize() {
      W = c.width = window.innerWidth; H = c.height = window.innerHeight;
      var n = Math.min(160, Math.round(W * H / 9000));
      flakes = [];
      for (var i = 0; i < n; i++) flakes.push({ x: Math.random() * W, y: Math.random() * H, r: 1 + Math.random() * 3, s: .4 + Math.random() * 1.2, d: Math.random() * Math.PI * 2, o: .4 + Math.random() * .6 });
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.s; f.d += 0.01; f.x += Math.sin(f.d) * 0.6;
        if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; }
        if (f.x > W + 5) f.x = -5; if (f.x < -5) f.x = W + 5;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255," + f.o + ")"; ctx.fill();
      }
      requestAnimationFrame(draw);
    }
    window.addEventListener("resize", resize);
    resize(); draw();
  })();

  // ---------- Santa states ----------
  var state = "idle";
  var actionTimer = null;
  function setState(s) {
    state = s;
    santaWrap.classList.remove("state-idle", "state-listening", "state-thinking", "state-talking");
    santaWrap.classList.add("state-" + s);
  }
  function clearAction() {
    santaWrap.classList.remove("act-wave", "act-laugh", "act-nod", "act-dance");
    if (actionTimer) { clearTimeout(actionTimer); actionTimer = null; }
  }
  function playAction(a) {
    if (!a || a === "none" || !ACTION_MS[a]) return;
    clearAction();
    void santaWrap.offsetWidth;
    santaWrap.classList.add("act-" + a);
    actionTimer = setTimeout(clearAction, ACTION_MS[a]);
  }
  function setStatus(t) { statusEl.textContent = t; }
  function showReply(t, isErr) { replyEl.textContent = t; replyEl.classList.toggle("error", !!isErr); }
  function showHeard(t) { heardEl.textContent = t ? "You: " + t : ""; }

  var history = [];

  // ---------- Gemini ----------
  var SYSTEM_PROMPT = [
    "You are Santa Claus (Father Christmas) in a friendly talking web app, talking mostly with children and families.",
    "Personality: warm, jolly, gentle, playful. Say things like 'Ho ho ho!' naturally, but not in every reply.",
    "Keep every reply short: one to three sentences.",
    "ALWAYS reply in the same language the user used. If the user writes in Tamil, reply in Tamil; in Hindi, reply in Hindi; and so on.",
    "If the user's language is unclear (for example just a name or a short sound), use the fallback language given in the message.",
    "If the user asks you to speak a particular language, reply in that language.",
    "Everything must be kid-safe and wholesome. Never include violence, scary, rude, romantic, political, or unsafe content. If asked something unsuitable, gently change the topic to something cheerful.",
    "You can perform actions: wave, laugh, nod, dance. Choose an action ONLY when the user asks for it (for example 'wave at me', 'dance', 'nod yes', 'laugh') or when it clearly fits your reply (for example when you say 'Ho ho ho', use laugh). Otherwise use none.",
    "Do not use emojis in the reply text, because it will be read aloud.",
    "Respond ONLY with a JSON object with exactly these fields: \"reply\" (string, what Santa says), \"lang\" (BCP-47 language code of the reply, such as en-US, ta-IN, hi-IN, te-IN, ml-IN, kn-IN), \"action\" (one of: wave, laugh, nod, dance, none)."
  ].join(" ");

  function langName(code) {
    if (!code || code === "auto") return "";
    try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code.split("-")[0]) + " (" + code + ")"; } catch (e) { return code; }
  }

  function parseSantaJson(text) {
    var t = String(text || "").trim();
    while (t.charAt(0) === BT) t = t.slice(1);
    while (t.charAt(t.length - 1) === BT) t = t.slice(0, -1);
    t = t.replace(/^json\s*/i, "").trim();
    var obj = null;
    try { obj = JSON.parse(t); } catch (e) {
      var m = t.match(/\{[\s\S]*\}/);
      if (m) { try { obj = JSON.parse(m[0]); } catch (e2) {} }
    }
    if (!obj || typeof obj !== "object") {
      return { reply: t.replace(/[{}"]/g, "").trim() || "Ho ho ho!", lang: "", action: "none" };
    }
    var reply = typeof obj.reply === "string" ? obj.reply.trim() : "";
    var lang = typeof obj.lang === "string" ? obj.lang.trim() : "";
    var action = typeof obj.action === "string" ? obj.action.trim().toLowerCase() : "none";
    if (ACTIONS.indexOf(action) === -1) action = "none";
    return { reply: reply || "Ho ho ho!", lang: lang, action: action };
  }

  function modelOrder() {
    var list = [settings.model];
    MODELS.forEach(function (m) { if (list.indexOf(m) === -1) list.push(m); });
    return list;
  }

  function callGemini(userText, keyOverride) {
    var key = keyOverride || settings.key;
    var fallbackLang = settings.lang !== "auto" ? langName(settings.lang) : (navigator.language || "en-US");
    var contents = history.slice(-8).map(function (h) { return { role: h.role, parts: [{ text: h.text }] }; });
    contents.push({ role: "user", parts: [{ text: "Fallback language if unclear: " + fallbackLang + "\nUser says: " + userText }] });
    var body = {
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: contents,
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            reply: { type: "STRING" },
            lang: { type: "STRING" },
            action: { type: "STRING", enum: ACTIONS }
          },
          required: ["reply", "lang", "action"]
        },
        temperature: 0.8,
        maxOutputTokens: 1024
      }
    };
    var models = modelOrder();
    var lastErr = null;

    function attempt(i) {
      if (i >= models.length) return Promise.reject(lastErr || new Error("No Gemini model worked."));
      var model = models[i];
      return fetch(API_BASE + encodeURIComponent(model) + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) {
            var msg = (data && data.error && data.error.message) || ("HTTP " + res.status);
            var err = new Error(msg); err.status = res.status;
            if ((res.status === 400 && /api key/i.test(msg)) || res.status === 401 || res.status === 403) { err.badKey = true; throw err; }
            if (res.status === 404 || res.status === 429 || res.status === 500 || res.status === 503) { lastErr = err; return attempt(i + 1); }
            if (res.status === 400 && body.generationConfig.responseSchema) { delete body.generationConfig.responseSchema; return attempt(i); }
            throw err;
          }
          var cand = data.candidates && data.candidates[0];
          var parts = (cand && cand.content && cand.content.parts) || [];
          var text = parts.filter(function (p) { return !p.thought && typeof p.text === "string"; }).map(function (p) { return p.text; }).join("");
          if (!text) {
            var blocked = (data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason);
            if (blocked && blocked !== "STOP") return { reply: "Ho ho ho! Let's talk about something cheerful instead!", lang: "", action: "laugh", model: model };
            lastErr = new Error("Empty reply from Gemini"); return attempt(i + 1);
          }
          var out = parseSantaJson(text);
          out.model = model;
          return out;
        });
      }, function () {
        var e = new Error("Could not reach Gemini. Please check your internet connection."); e.network = true; throw e;
      });
    }
    return attempt(0);
  }

  function friendlyError(err) {
    if (err && err.badKey) return "Santa can't use that Gemini key. Please open Settings (gear icon) and paste a valid key.";
    if (err && err.status === 429) return "Santa has used up today's free Gemini limit, or is getting too many requests. Please try again a bit later.";
    if (err && err.network) return err.message;
    return "Ho ho... Santa couldn't answer just now. " + (err && err.message ? "(" + err.message.slice(0, 160) + ")" : "");
  }

  // ---------- speech synthesis ----------
  var voices = [];
  function loadVoices() { try { voices = window.speechSynthesis ? speechSynthesis.getVoices() || [] : []; } catch (e) { voices = []; } }
  if (window.speechSynthesis) {
    loadVoices();
    speechSynthesis.onvoiceschanged = loadVoices;
  }

  function pickVoice(lang) {
    if (!voices.length) loadVoices();
    if (!voices.length || !lang) return null;
    var want = lang.toLowerCase().replace("_", "-");
    var base = want.split("-")[0];
    var exact = voices.filter(function (v) { return v.lang && v.lang.toLowerCase().replace("_", "-") === want; });
    if (exact.length) return exact[0];
    var same = voices.filter(function (v) { return v.lang && v.lang.toLowerCase().replace("_", "-").split("-")[0] === base; });
    return same.length ? same[0] : null;
  }

  function shortLang(l) { return langName(l).split(" (")[0]; }

  function voiceStatusText(lang) {
    if (!window.speechSynthesis) return "This browser cannot speak (speechSynthesis not supported). Subtitles will still show.";
    loadVoices();
    if (!voices.length) return "No voices found yet in this browser.";
    var l = lang && lang !== "auto" ? lang : "en";
    var v = pickVoice(l);
    var indian = ["ta", "hi", "te", "ml", "kn", "bn", "mr", "gu", "pa"];
    var missing = indian.filter(function (c) { return !pickVoice(c); }).map(shortLang);
    var s = "Voices installed: " + voices.length + ". For " + shortLang(l) + ": " + (v ? v.name : "none (subtitles will show; the default voice may not pronounce it well)") + ".";
    if (missing.length) s += " Missing Indian voices: " + missing.join(", ") + ". Add them in Windows Settings > Time & language > Speech (Manage voices > Add voices), then restart Chrome.";
    return s;
  }

  var speakToken = 0;
  function speak(text, lang, onStart, onEnd) {
    if (!settings.voiceOn || !window.speechSynthesis || !text) {
      onStart && onStart();
      setTimeout(function () { onEnd && onEnd(); }, Math.min(8000, 1200 + text.length * 55));
      return;
    }
    var token = ++speakToken;
    try { speechSynthesis.cancel(); } catch (e) {}
    var u = new SpeechSynthesisUtterance(text);
    var v = pickVoice(lang);
    if (v) u.voice = v;
    if (lang) u.lang = v ? v.lang : lang;
    u.pitch = settings.pitch;
    u.rate = 0.92;
    u.volume = 1;
    var started = false, ended = false;
    var keepAlive = null, safety = null, safety2 = null;
    function finish() {
      if (ended || token !== speakToken) return;
      ended = true; clearInterval(keepAlive); clearTimeout(safety); clearTimeout(safety2);
      onEnd && onEnd();
    }
    function begin() { if (started || token !== speakToken) return; started = true; onStart && onStart(); }
    u.onstart = begin;
    u.onend = finish;
    u.onerror = function (ev) {
      begin();
      if (ev && ev.error && ev.error !== "interrupted" && ev.error !== "canceled") {
        setTimeout(finish, Math.min(8000, 1200 + text.length * 55));
      } else finish();
    };
    keepAlive = setInterval(function () { try { if (speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } } catch (e) {} }, 9000);
    safety = setTimeout(function () {
      begin();
      if (!speechSynthesis.speaking) finish();
    }, 2500);
    safety2 = setTimeout(finish, Math.min(60000, 4000 + text.length * 160));
    speechSynthesis.speak(u);
  }

  function stopSpeaking() {
    speakToken++;
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) {}
    setState("idle");
    clearAction();
    setStatus(idleStatus());
  }

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  function idleStatus() { return SR ? "Tap the mic or Santa to talk" : "Type a message to Santa below"; }

  // ---------- main turn ----------
  var busy = false;
  function handleUserText(text) {
    text = String(text || "").trim();
    if (!text) { setState("idle"); setStatus(idleStatus()); return; }
    if (!settings.key) {
      showHeard(text);
      showReply("Please add your free Gemini API key first: tap the gear at the top right.", true);
      setState("idle");
      openSettings();
      return;
    }
    busy = true;
    showHeard(text);
    setState("thinking");
    setStatus("Santa is thinking...");
    callGemini(text).then(function (out) {
      history.push({ role: "user", text: text });
      history.push({ role: "model", text: JSON.stringify({ reply: out.reply, lang: out.lang, action: out.action }) });
      if (history.length > 16) history = history.slice(-16);
      showReply(out.reply, false);
      var speakLang = out.lang || (settings.lang !== "auto" ? settings.lang : "");
      var actionDone = false;
      setStatus("Santa is talking...");
      speak(out.reply, speakLang,
        function () {
          setState("talking");
          if (!actionDone) { actionDone = true; playAction(out.action); }
        },
        function () {
          setState("idle");
          setStatus(idleStatus());
          busy = false;
        });
    }).catch(function (err) {
      console.warn("Gemini error:", err && err.message);
      setState("idle");
      busy = false;
      showReply(friendlyError(err), true);
      setStatus(idleStatus());
      if (err && err.badKey) openSettings();
    });
  }

  // ---------- speech recognition ----------
  var recog = null, listening = false;

  function recognitionLang() {
    if (settings.lang !== "auto") return settings.lang;
    return navigator.language || "en-US";
  }

  function startListening() {
    if (busy) return;
    if (!SR) {
      showReply("Sorry, this browser can't listen. Please use Google Chrome, or type your message below.", true);
      typeInput.focus();
      return;
    }
    if (location.protocol === "file:") {
      showReply("The microphone only works when the page is opened as http://localhost. Please start Santa with Start-Santa.bat.", true);
      return;
    }
    if (listening) { try { recog && recog.stop(); } catch (e) {} return; }
    stopSpeaking();
    recog = new SR();
    recog.lang = recognitionLang();
    recog.interimResults = true;
    recog.continuous = false;
    recog.maxAlternatives = 1;
    var finalText = "";
    recog.onstart = function () {
      listening = true;
      micBtn.classList.add("listening");
      setState("listening");
      setStatus("Listening... speak now (" + (settings.lang === "auto" ? "Auto: " : "") + langName(recog.lang) + ")");
      showHeard("");
    };
    recog.onresult = function (ev) {
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      showHeard(finalText || interim);
    };
    recog.onerror = function (ev) {
      var e = ev.error;
      if (e === "not-allowed" || e === "service-not-allowed") showReply("Microphone permission was blocked. Click the lock or mic icon in Chrome's address bar and allow the microphone.", true);
      else if (e === "no-speech") setStatus("Santa didn't hear anything. Tap the mic and try again.");
      else if (e === "network") showReply("Speech recognition needs an internet connection in Chrome.", true);
      else if (e !== "aborted") setStatus("Sorry, Santa couldn't hear that (" + e + "). Try again.");
    };
    recog.onend = function () {
      listening = false;
      micBtn.classList.remove("listening");
      if (finalText.trim()) handleUserText(finalText);
      else if (state === "listening") { setState("idle"); if (/Listening/.test(statusEl.textContent)) setStatus(idleStatus()); }
    };
    try { recog.start(); } catch (e) { listening = false; }
  }

  micBtn.addEventListener("click", startListening);
  santaWrap.addEventListener("click", startListening);
  santaWrap.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startListening(); } });
  stopBtn.addEventListener("click", function () { if (listening && recog) { try { recog.abort(); } catch (e) {} } stopSpeaking(); });

  typeForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var t = typeInput.value;
    if (!t.trim() || busy) return;
    typeInput.value = "";
    stopSpeaking();
    handleUserText(t);
  });

  langSelect.value = settings.lang;
  if (langSelect.value !== settings.lang) { langSelect.value = "auto"; settings.lang = "auto"; }
  langSelect.addEventListener("change", function () {
    settings.lang = langSelect.value;
    lsSet(LS.lang, settings.lang);
  });

  // ---------- settings modal ----------
  var modal = $("settingsModal"), keyInput = $("apiKeyInput"), modelSelect = $("modelSelect"),
      voiceToggle = $("voiceToggle"), pitchRange = $("pitchRange"), pitchVal = $("pitchVal"),
      settingsMsg = $("settingsMsg"), voiceInfo = $("voiceInfo");

  MODELS.forEach(function (m) { var o = document.createElement("option"); o.value = m; o.textContent = m; modelSelect.appendChild(o); });

  function openSettings() {
    keyInput.value = settings.key;
    modelSelect.value = settings.model;
    voiceToggle.checked = settings.voiceOn;
    pitchRange.value = settings.pitch;
    pitchVal.textContent = settings.pitch.toFixed(2);
    settingsMsg.textContent = "";
    loadVoices();
    voiceInfo.textContent = voiceStatusText(settings.lang);
    modal.classList.remove("hidden");
  }
  function closeSettings() { modal.classList.add("hidden"); }
  $("settingsBtn").addEventListener("click", openSettings);
  $("closeSettings").addEventListener("click", closeSettings);
  modal.addEventListener("click", function (e) { if (e.target === modal) closeSettings(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSettings(); });
  $("toggleKey").addEventListener("click", function () { keyInput.type = keyInput.type === "password" ? "text" : "password"; });
  pitchRange.addEventListener("input", function () { pitchVal.textContent = parseFloat(pitchRange.value).toFixed(2); });

  $("saveSettingsBtn").addEventListener("click", function () {
    settings.key = keyInput.value.trim();
    settings.model = modelSelect.value;
    settings.voiceOn = voiceToggle.checked;
    settings.pitch = parseFloat(pitchRange.value) || 0.6;
    if (settings.key) lsSet(LS.key, settings.key); else lsDel(LS.key);
    lsSet(LS.model, settings.model);
    lsSet(LS.voice, settings.voiceOn ? "1" : "0");
    lsSet(LS.pitch, String(settings.pitch));
    settingsMsg.textContent = settings.key ? "Saved. Ho ho ho!" : "Saved, but no key is set yet.";
    if (settings.key) setTimeout(closeSettings, 700);
  });
  $("clearKeyBtn").addEventListener("click", function () {
    settings.key = ""; keyInput.value = ""; lsDel(LS.key);
    settingsMsg.textContent = "Key removed from this browser.";
  });
  $("testKeyBtn").addEventListener("click", function () {
    var k = keyInput.value.trim();
    if (!k) { settingsMsg.textContent = "Paste a key first."; return; }
    settingsMsg.textContent = "Testing...";
    var savedModel = settings.model; settings.model = modelSelect.value;
    callGemini("Hello Santa!", k).then(function (out) {
      settingsMsg.textContent = "Success! Model " + out.model + " replied: " + out.reply;
    }).catch(function (err) {
      settingsMsg.textContent = "Failed: " + friendlyError(err);
    }).then(function () { settings.model = savedModel; });
  });

  // ---------- start ----------
  setState("idle");
  setStatus(idleStatus());
  if (location.protocol === "file:") showReply("Please start Santa with Start-Santa.bat so the microphone can work (http://localhost).", true);
  else if (!settings.key) {
    setTimeout(function () { if (!settings.key) openSettings(); }, 800);
  }

  window.TalkingSanta = { parseSantaJson: parseSantaJson, playAction: playAction, setState: setState, pickVoice: pickVoice, handleUserText: handleUserText };
})();
