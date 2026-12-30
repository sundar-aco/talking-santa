/* Talking Bluey v4.4 - plain JS, no build step, no paid services.
   Speech -> text : Web Speech API (SpeechRecognition) + MediaRecorder -> Gemini audio fallback
   Brain          : Google Gemini API (free tier), called from the browser with the user's own key
   Text -> speech : Sarvam AI Bulbul v3 (when a Sarvam key is saved), else Gemini native TTS (Leda), with lively online/browser fallback
   The API key is stored only in this browser's localStorage. */
(function () {
  "use strict";

  var LS = {
    key: "talkingBluey.geminiKey",
    lang: "talkingBluey.lang",
    model: "talkingBluey.model",
    voice: "talkingBluey.voiceOn",
    pitch: "talkingBluey.pitch",
    online: "talkingBluey.onlineVoice",
    sarvamKey: "talkingBluey.sarvamKey",
    sarvamSpeaker: "talkingBluey.sarvamSpeaker"
  };
  var OLD_LS = {
    key: "talkingSanta.geminiKey",
    lang: "talkingSanta.lang",
    model: "talkingSanta.model",
    voice: "talkingSanta.voiceOn",
    online: "talkingSanta.onlineVoice"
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
  var ACTION_MS = { wave: 2500, laugh: 2700, nod: 1900, dance: 45000 };   // v3.5: safety cap only; each tune ends itself via onEnded
  var BT = String.fromCharCode(96);

  // Storage: localStorage, with an in-memory fallback when the browser blocks it
  // (e.g. Safari Private Browsing). Values saved here still work for this visit.
  var memStore = {}, storageBlocked = false;
  function lsGet(k, d) {
    if (Object.prototype.hasOwnProperty.call(memStore, k)) return memStore[k] === null ? d : memStore[k];
    try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { storageBlocked = true; return d; }
  }
  function lsSet(k, v) {
    v = String(v);
    try { localStorage.setItem(k, v); delete memStore[k]; return true; }
    catch (e) { storageBlocked = true; memStore[k] = v; return false; }
  }
  function lsDel(k) {
    try { localStorage.removeItem(k); delete memStore[k]; }
    catch (e) { storageBlocked = true; memStore[k] = null; }
  }
  // Pasted keys from phones often carry spaces, newlines, quotes or zero-width characters.
  // Pasted keys from phones often carry spaces, newlines, smart quotes, labels or zero-width characters.
  // v3.5: also extract the key token itself when the user pasted surrounding text.
  // Supports classic Google keys (AIza...) and newer AI Studio authorization keys (AQ....).
  function cleanKey(k) {
    var s = String(k || "")
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
      .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
      .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"');
    var m = s.match(/AIza[0-9A-Za-z_\-]{20,}/);
    if (m) return m[0];
    m = s.match(/AQ\.[0-9A-Za-z_.\-]{20,}/);
    if (m) return m[0].replace(/\.+$/, "");
    return s.replace(/[\s"'`]/g, "");
  }

  // v4.4: Sarvam AI keys look like "sk_...". Strip spaces, quotes, zero-width characters and labels.
  function cleanSarvamKey(k) {
    var s = String(k || "")
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
      .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
      .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"');
    var m = s.match(/sk_[0-9A-Za-z_\-]{8,}/);
    if (m) return m[0];
    return s.replace(/[\s"'`]/g, "");
  }
  var SARVAM_SPEAKERS = ["kavitha", "ritu", "suhani", "ishita"];

  // v4.0: Seamless migration from talkingSanta.* so an existing saved Gemini key works immediately.
  var migratedKey = cleanKey(lsGet(LS.key, "") || lsGet(OLD_LS.key, ""));
  var settings = {
    key: migratedKey,
    lang: lsGet(LS.lang, "") || lsGet(OLD_LS.lang, "auto"),
    model: lsGet(LS.model, "") || lsGet(OLD_LS.model, MODELS[0]),
    voiceOn: (lsGet(LS.voice, "") || lsGet(OLD_LS.voice, "1")) === "1",
    pitch: parseFloat(lsGet(LS.pitch, "1.12")) || 1.12,
    onlineVoice: lsGet(LS.online, "") || lsGet(OLD_LS.online, "gemini"),
    sarvamKey: cleanSarvamKey(lsGet(LS.sarvamKey, "")),
    sarvamSpeaker: lsGet(LS.sarvamSpeaker, "kavitha")
  };
  if (SARVAM_SPEAKERS.indexOf(settings.sarvamSpeaker) === -1) settings.sarvamSpeaker = "kavitha";
  if (settings.pitch < 0.8 || settings.pitch > 1.4) settings.pitch = 1.12;
  if (settings.key) lsSet(LS.key, settings.key);
  if (MODELS.indexOf(settings.model) === -1) settings.model = MODELS[0];
  if (settings.onlineVoice === "auto" && lsGet("talkingBluey.voiceModeV40", "") !== "1") settings.onlineVoice = "gemini";
  if (["gemini", "auto", "always", "never"].indexOf(settings.onlineVoice) === -1) settings.onlineVoice = "gemini";
  lsSet("talkingBluey.voiceModeV40", "1");

  var $ = function (id) { return document.getElementById(id); };
  var blueyWrap = $("blueyWrap"), statusEl = $("status"), heardEl = $("heard"), replyEl = $("replyText");
  var micBtn = $("micBtn"), stopBtn = $("stopBtn"), langSelect = $("langSelect");
  var typeForm = $("typeForm"), typeInput = $("typeInput");

  // ---------- sunny clouds & colorful floating soap bubbles ----------
  (function skyFx() {
    var c = $("skyFx");
    if (!c) return;
    var ctx = c.getContext("2d"), clouds = [], bubbles = [], W, H;
    var BUBBLE_COLORS = [
      "rgba(255,255,255,0.55)",
      "rgba(255,209,102,0.45)",
      "rgba(255,140,180,0.42)",
      "rgba(130,220,255,0.5)",
      "rgba(170,240,160,0.45)"
    ];
    function resize() {
      W = c.width = window.innerWidth; H = c.height = window.innerHeight;
      clouds = [];
      for (var i = 0; i < 0; i++) {
        clouds.push({
          x: Math.random() * W,
          y: 26 + Math.random() * Math.min(260, H * 0.34),
          s: 0.65 + Math.random() * 0.75,
          vx: 0.14 + Math.random() * 0.22
        });
      }
      var nb = Math.min(28, Math.max(12, Math.round(W * H / 38000)));
      bubbles = [];
      for (var j = 0; j < nb; j++) {
        bubbles.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: 6 + Math.random() * 14,
          vy: 0.28 + Math.random() * 0.52,
          d: Math.random() * Math.PI * 2,
          col: BUBBLE_COLORS[j % BUBBLE_COLORS.length]
        });
      }
    }
    function drawCloud(x, y, s) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.fillStyle = "rgba(255,255,255,0.62)";
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.arc(24, -8, 32, 0, Math.PI * 2);
      ctx.arc(54, -2, 26, 0, Math.PI * 2);
      ctx.arc(26, 12, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < clouds.length; i++) {
        var cl = clouds[i];
        cl.x += cl.vx;
        if (cl.x > W + 110) cl.x = -120;
        drawCloud(cl.x, cl.y, cl.s);
      }
      for (var j = 0; j < bubbles.length; j++) {
        var b = bubbles[j];
        b.y -= b.vy; b.d += 0.015; b.x += Math.sin(b.d) * 0.45;
        if (b.y < -b.r - 8) { b.y = H + b.r + 8; b.x = Math.random() * W; }
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = b.col; ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.72)"; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.beginPath(); ctx.arc(b.x - b.r * 0.32, b.y - b.r * 0.32, b.r * 0.22, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fill();
      }
      requestAnimationFrame(draw);
    }
    window.addEventListener("resize", resize);
    resize(); draw();
  })();

  // ---------- Bluey states ----------

  var vidIdle = $("vidIdle"), vidTalk = $("vidTalk"), vidDance = $("vidDance");
  function playVid(v) {
    if (!v) return;
    try {
      v.muted = true;
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }
  function syncStageVideos() {
    var dancing = blueyWrap && blueyWrap.classList.contains("act-dance");
    var talking = state === "talking" && !dancing;
    playVid(vidIdle);
    if (talking) playVid(vidTalk);
    if (dancing) playVid(vidDance);
  }
  document.addEventListener("pointerdown", syncStageVideos, { passive: true });
  var state = "idle";
  var actionTimer = null;
  function emit(name, detail) { try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {} }
  function setState(s) {
    state = s;
    emit("bluey:state", s);
    blueyWrap.classList.remove("state-idle", "state-listening", "state-thinking", "state-talking");
    blueyWrap.classList.add("state-" + s);
    syncStageVideos();
  }
  function clearAction() {
    var wasDance = blueyWrap.classList.contains("act-dance");
    blueyWrap.classList.remove("act-wave", "act-laugh", "act-nod", "act-dance", "dance-dancemode", "dance-keepyuppy", "dance-grannies", "dance-freeze", "dance-sleepytime");
    if (actionTimer) { clearTimeout(actionTimer); actionTimer = null; }
    if (wasDance) {
      stopDanceMusic();
      emit("bluey:danceend");
      syncStageVideos();
    }
  }
  function playAction(a, opts) {
    if (!a || a === "none" || !ACTION_MS[a]) return;
    opts = opts || {};
    clearAction();
    void blueyWrap.offsetWidth;
    blueyWrap.classList.add("act-" + a);
    syncStageVideos();
    emit("bluey:action", a);
    if (a === "dance") {
      var dstyle = DANCE_TUNES[opts.style] ? opts.style : "dancemode";
      blueyWrap.classList.add("dance-" + dstyle);
      startDanceMusic({
        style: dstyle,
        gain: opts.soft ? 0.18 : 0.38,
        onEnded: function () { clearAction(); }
      });
    }
    actionTimer = setTimeout(clearAction, ACTION_MS[a]);
  }
  function setStatus(t) { statusEl.textContent = t; }
  function showReply(t, isErr) { replyEl.textContent = t; replyEl.classList.toggle("error", !!isErr); }
  function showHeard(t) { heardEl.textContent = t ? "You: " + t : ""; }

  var history = [];

  // ---------- Gemini ----------
  var SYSTEM_PROMPT = [
    "You are Bluey, the cheerful, imaginative 7-year-old Blue Heeler puppy from Brisbane, talking with a young child and their family in a friendly talking web app.",
    "Personality: warm, playful, silly, kind, curious, and full of imagination. Occasionally use fun Bluey phrases naturally like 'Hooray!', 'For real life!', or 'Wackadoo!', but never in every sentence.",
    "NEVER repeat, parrot, or echo what the user just said. Always reciprocate with a genuine, direct, proper answer to their question or a playful, natural response to what they shared — like a real talking friend, not an echo toy.",
    "Keep every reply short: one to three sentences.",
    "Write the whole reply only in the script of that one language; never mix in words or characters from another language (for example, never put Korean, Hindi or English words inside a Tamil reply). " +
    "ALWAYS reply in the same language the user used. If the user writes in Tamil, reply in Tamil; in Hindi, reply in Hindi; and so on.",
    "If the user's language is unclear (for example just a name or a short sound), use the fallback language given in the message.",
    "If the user asks you to speak a particular language, reply in that language.",
    "Everything must be kid-safe and wholesome. Never include violence, scary, rude, romantic, political, or unsafe content. If asked something unsuitable, gently change the topic to a fun game or something cheerful.",
    "You can perform actions: wave, laugh, nod, dance. Choose an action ONLY when the user asks for it (for example 'wave at me', 'dance', 'nod yes', 'laugh') or when it clearly fits your reply (for example when you say 'Hooray!' or giggle, use laugh). Otherwise use none.",
    "Do not use emojis in the reply text, because it will be read aloud.",
    "Respond ONLY with a JSON object with exactly these fields: \"reply\" (string, what Bluey says), \"lang\" (BCP-47 language code of the reply, such as en-US, ta-IN, hi-IN, te-IN, ml-IN, kn-IN), \"action\" (one of: wave, laugh, nod, dance, none)."
  ].join(" ");

  function langName(code) {
    if (!code || code === "auto") return "";
    try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code.split("-")[0]) + " (" + code + ")"; } catch (e) { return code; }
  }

  function parseBlueyJson(text) {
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
      return { reply: t.replace(/[{}"]/g, "").trim() || "Hooray!", lang: "", action: "none" };
    }
    var reply = typeof obj.reply === "string" ? obj.reply.trim() : "";
    var lang = typeof obj.lang === "string" ? obj.lang.trim() : "";
    var action = typeof obj.action === "string" ? obj.action.trim().toLowerCase() : "none";
    if (ACTIONS.indexOf(action) === -1) action = "none";
    return { reply: reply || "Hooray!", lang: lang, action: action,
      heard: typeof obj.heard === "string" ? obj.heard.trim() : "",
      answer: typeof obj.answer === "string" ? obj.answer.trim() : "", riddle: obj.riddle === true };
  }

  function modelOrder() {
    var list = [settings.model];
    MODELS.forEach(function (m) { if (list.indexOf(m) === -1) list.push(m); });
    return list;
  }

  // v3 hook: fun.js sets this to describe the child (name, age) to Gemini.
  var kidInfo = function () { return ""; };
  function systemPrompt(extra) {
    var k = "";
    try { k = kidInfo() || ""; } catch (e) {}
    return SYSTEM_PROMPT + (k ? " " + k : "") + (extra ? " " + extra : "");
  }

  // v3.5: decide whether a Gemini error is really about the API key itself.
  function isKeyError(status, data, msg) {
    var err = (data && data.error) || {};
    var reasons = [];
    (err.details || []).forEach(function (d) { if (d && d.reason) reasons.push(String(d.reason)); });
    var text = String(msg || "") + " " + reasons.join(" ");
    if (/api[ _-]?key|API_KEY|ACCESS_TOKEN_TYPE_UNSUPPORTED|leaked|credential/i.test(text)) return status === 400 || status === 401 || status === 403;
    if (status === 401) return true;
    // 403 "Permission denied" without any key wording may be model/project specific: try other models first.
    return false;
  }

  function callGemini(userText, keyOverride, opts) {
    opts = opts || {};
    var key = keyOverride || settings.key;
    var fallbackLang = settings.lang !== "auto" ? langName(settings.lang) : (navigator.language || "en-US");
    var contents = [];
    if (!opts.noHistory) contents = contents.concat(history.slice(-8).map(function (h) { return { role: h.role, parts: [{ text: h.text }] }; }));
    contents.push({ role: "user", parts: [{ text: "Fallback language if unclear: " + fallbackLang + "\n" + (opts.label || "User says") + ": " + userText }] });
    var body = {
      systemInstruction: { parts: [{ text: systemPrompt(opts.system) }] },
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
        temperature: opts.temperature || 0.8,
        maxOutputTokens: opts.maxTokens || 1024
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
            var keyErr = isKeyError(res.status, data, msg);
            if (keyErr) err.badKey = true;
            // Key errors and model-specific 401/403/404/429/5xx: try the remaining fallback models first.
            if (keyErr || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 429 || res.status === 500 || res.status === 503) {
              if (!(lastErr && lastErr.badKey && !keyErr)) lastErr = err;
              return attempt(i + 1);
            }
            if (res.status === 400 && body.generationConfig.responseSchema) { delete body.generationConfig.responseSchema; return attempt(i); }
            throw err;
          }
          var cand = data.candidates && data.candidates[0];
          var parts = (cand && cand.content && cand.content.parts) || [];
          var text = parts.filter(function (p) { return !p.thought && typeof p.text === "string"; }).map(function (p) { return p.text; }).join("");
          if (!text) {
            var blocked = (data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason);
            if (blocked && blocked !== "STOP") return { reply: "Hooray! Let's play a fun game or talk about something cheerful instead!", lang: "", action: "laugh", model: model };
            lastErr = new Error("Empty reply from Gemini"); return attempt(i + 1);
          }
          var out = parseBlueyJson(text);
          out.model = model;
          return out;
        });
      }, function () {
        var e = new Error("Could not reach Gemini. Please check your internet connection."); e.network = true; throw e;
      });
    }
    return attempt(0);
  }

  function callGeminiAudio(base64Audio, mimeType, keyOverride) {
    var key = keyOverride || settings.key;
    var cleanMime = String(mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
    var fallbackLang = settings.lang !== "auto" ? langName(settings.lang) : (navigator.language || "en-US");
    var contents = history.slice(-8).map(function (h) { return { role: h.role, parts: [{ text: h.text }] }; });
    contents.push({
      role: "user",
      parts: [
        { inlineData: { mimeType: cleanMime, data: base64Audio } },
        { text: "Listen carefully to the spoken audio above. First put a brief transcription of what the user said in the JSON field \"heard\" (in the language they spoke, or empty string if only silence/noise). Then reply as Bluey in \"reply\", \"lang\", and \"action\". Fallback language if unclear: " + fallbackLang + "." }
      ]
    });
    var body = {
      systemInstruction: { parts: [{ text: systemPrompt("Respond ONLY with a JSON object containing \"heard\", \"reply\", \"lang\", and \"action\".") }] },
      contents: contents,
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            heard: { type: "STRING" },
            reply: { type: "STRING" },
            lang: { type: "STRING" },
            action: { type: "STRING", enum: ACTIONS }
          },
          required: ["heard", "reply", "lang", "action"]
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
            var keyErr = isKeyError(res.status, data, msg);
            if (keyErr) err.badKey = true;
            // Key errors and model-specific 401/403/404/429/5xx: try the remaining fallback models first.
            if (keyErr || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 429 || res.status === 500 || res.status === 503) {
              if (!(lastErr && lastErr.badKey && !keyErr)) lastErr = err;
              return attempt(i + 1);
            }
            if (res.status === 400 && body.generationConfig.responseSchema) { delete body.generationConfig.responseSchema; return attempt(i); }
            throw err;
          }
          var cand = data.candidates && data.candidates[0];
          var parts = (cand && cand.content && cand.content.parts) || [];
          var text = parts.filter(function (p) { return !p.thought && typeof p.text === "string"; }).map(function (p) { return p.text; }).join("");
          if (!text) {
            var blocked = (data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason);
            if (blocked && blocked !== "STOP") return { heard: "", reply: "Hooray! Let's play a fun game or talk about something cheerful instead!", lang: "", action: "laugh", model: model };
            lastErr = new Error("Empty reply from Gemini"); return attempt(i + 1);
          }
          var out = parseBlueyJson(text);
          out.model = model;
          return out;
        });
      }, function () {
        var e = new Error("Could not reach Gemini. Please check your internet connection."); e.network = true; throw e;
      });
    }
    return attempt(0);
  }

  function shortErr(err) {
    var m = String((err && err.message) || "").replace(/\s+/g, " ").trim();
    if (m.length > 160) m = m.slice(0, 157) + "...";
    return m;
  }
  function friendlyError(err) {
    if (err && err.badKey) {
      var why = shortErr(err);
      return "Bluey can't use that Gemini key" + (why ? " (" + why + ")" : "") + ". Open Settings ⚙️ to check it, or create a new key at aistudio.google.com/apikey and paste it.";
    }
    if (err && err.status === 429) return "Bluey has used up today's free Gemini limit, or is getting too many requests. Please try again a bit later.";
    if (err && err.network) return err.message;
    return "Oh biscuits! Bluey couldn't answer just now. " + (err && err.message ? "(" + err.message.slice(0, 160) + ")" : "");
  }

  // ---------- speech synthesis ----------
  var voices = [];
  function loadVoices() { try { voices = window.speechSynthesis ? speechSynthesis.getVoices() || [] : []; } catch (e) { voices = []; } }
  if (window.speechSynthesis) {
    loadVoices();
    speechSynthesis.onvoiceschanged = loadVoices;
  }

  // Male voice names (Microsoft / Google / Apple) and female names, used to make Santa sound male.
  var MALE_BY_LANG = {
    ta: ["valluvar"], hi: ["madhur"], te: ["mohan"], ml: ["midhun"], kn: ["gagan"],
    en: ["guy", "david", "mark", "ravi", "prabhat", "ryan", "george", "thomas", "christopher", "eric", "roger", "steffan", "google uk english male"],
    bn: ["bashkar"], mr: ["manohar"], gu: ["niranjan"], ur: ["salman"], pa: [],
    es: ["alvaro", "jorge", "pablo", "raul"], fr: ["henri", "claude", "jerome"], de: ["conrad", "killian", "stefan"],
    it: ["diego", "lisandro"], pt: ["antonio", "donato"], ru: ["dmitry"], ja: ["keita"], ko: ["injoon"],
    zh: ["yunxi", "yunjian", "yunyang"], ar: ["hamed", "shakir"], nl: ["maarten"], pl: ["marek"], tr: ["ahmet"]
  };
  var FEMALE_NAMES = ["female", "woman", "zira", "heera", "susan", "hazel", "linda", "catherine", "samantha", "karen", "victoria", "moira", "tessa", "fiona",
    "aria", "jenny", "michelle", "ana", "emma", "libby", "sonia", "maisie", "clara", "natasha",
    "pallavi", "swara", "kalpana", "shruti", "sapna", "sobhana", "ananya", "kajal", "tanishaa", "aarti", "kavya",
    "google हिन्दी", "lekha", "veena", "heera"];
  function nameHas(name, word) {
    var n = " " + name.toLowerCase().replace(/[^a-z\u0900-\u0dff]+/g, " ") + " ";
    return n.indexOf(" " + word + " ") !== -1 || (word.indexOf(" ") !== -1 && n.indexOf(word) !== -1);
  }
  function isFemaleVoice(v) {
    var n = (v.name || "").toLowerCase();
    if (/\bmale\b/.test(n) && !/female/.test(n)) return false;
    return FEMALE_NAMES.some(function (f) { return nameHas(n, f); });
  }
  if (MALE_BY_LANG.en.indexOf("andrew") === -1) MALE_BY_LANG.en.push("andrew");
  // Score a voice for Santa: higher = better (male voices score much higher than female ones).
  function scoreVoice(v, lang) {
    if (!v || !lang) return -1000;
    var want = lang.toLowerCase().replace("_", "-"), base = want.split("-")[0];
    var vl = (v.lang || "").toLowerCase().replace("_", "-");
    if (vl.split("-")[0] !== base) return -500;
    var score = 0;
    if (vl === want) score += 5;
    if (isFemaleVoice(v)) score -= 100;
    else if (isMaleVoice(v, base)) score += 100;
    if (/natural|online|neural/i.test(v.name || "")) score += 10;
    return score;
  }
  function isMaleVoice(v, base) {
    var n = (v.name || "").toLowerCase();
    if (isFemaleVoice(v)) return false;
    if (/\bmale\b/.test(n)) return true;
    var list = MALE_BY_LANG[base] || [];
    return list.some(function (m) { return nameHas(n, m); });
  }
  function voicesForLang(lang) {
    if (!voices.length) loadVoices();
    if (!voices.length || !lang) return [];
    var want = lang.toLowerCase().replace("_", "-");
    var base = want.split("-")[0];
    var same = voices.filter(function (v) { return v.lang && v.lang.toLowerCase().replace("_", "-").split("-")[0] === base; });
    // exact locale first
    same.sort(function (a, b) {
      var ea = a.lang.toLowerCase().replace("_", "-") === want ? 0 : 1;
      var eb = b.lang.toLowerCase().replace("_", "-") === want ? 0 : 1;
      return ea - eb;
    });
    return same;
  }
  // Prefer bright, cheerful, natural voices for Bluey (no elderly male bias)
  function scoreBlueyVoice(v, lang) {
    var n = (v.name || "").toLowerCase();
    var score = 0;
    if (/natural|online|neural|google/.test(n)) score += 40;
    if (/samantha|aria|jenny|karen|catherine|pallavi|swara|shruti|neerja|zira|female/.test(n)) score += 25;
    if (lang && v.lang && v.lang.toLowerCase().replace("_", "-") === lang.toLowerCase().replace("_", "-")) score += 15;
    return score;
  }
  function pickBrightVoice(lang) {
    var list = voicesForLang(lang).slice();
    if (!list.length) return null;
    list.sort(function (a, b) { return scoreBlueyVoice(b, lang) - scoreBlueyVoice(a, lang); });
    return list[0];
  }
  function pickVoice(lang) { return pickBrightVoice(lang); }

  function shortLang(l) { return langName(l).split(" (")[0]; }

  function voiceStatusText(lang) {
    if (!window.speechSynthesis) return "This browser cannot speak (speechSynthesis not supported). Subtitles will still show.";
    loadVoices();
    if (!voices.length) return "No voices found yet in this browser.";
    var l = lang && lang !== "auto" ? lang : "en";
    var v = pickBrightVoice(l);
    var any = pickVoice(l);
    var indian = ["ta", "hi", "te", "ml", "kn", "bn", "mr", "gu", "pa"];
    var missing = indian.filter(function (c) { return !pickVoice(c); }).map(shortLang);
    var s = "Voices installed: " + voices.length + ". For " + shortLang(l) + ": " + (v ? v.name : "online Bluey voice") + ".";
    s += " With a Gemini key saved, Bluey uses the bright Gemini voice (Leda) automatically.";
    if (missing.length) s += " Missing Indian voices: " + missing.join(", ") + ". Add them in Windows Settings > Time & language > Speech (Manage voices > Add voices), then restart Chrome.";
    return s;
  }

  var speakToken = 0;
  // Time of the last real user gesture (tap / key). Used to re-unlock audio after stopSpeaking().
  var lastGestureAt = 0;
  function inGesture() {
    try { if (navigator.userActivation && navigator.userActivation.isActive) return true; } catch (e) {}
    return Date.now() - lastGestureAt < 1500;
  }
  var ttsAudio = null;       // Audio element for the online voice
  var ttsUnlocked = false;
  var unlockPending = false;

  // Called from a user click so later audio playback is allowed by the browser.
  var SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZmZmIBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=";
  var speechPrimed = false;
  function primeSpeech() {
    if (speechPrimed || !window.speechSynthesis) return;
    try {
      var u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      speechSynthesis.speak(u);
      speechPrimed = true;
    } catch (e) {}
  }
  // Shared Web Audio context for festive dance music & mic silence detection
  var sharedAudioCtx = null;
  function ensureAudioCtx() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!sharedAudioCtx || sharedAudioCtx.state === "closed") sharedAudioCtx = new AC();
      if (sharedAudioCtx.state === "suspended") {
        var rp = sharedAudioCtx.resume();
        if (rp && rp.catch) rp.catch(function () {});
      }
      return sharedAudioCtx;
    } catch (e) { return null; }
  }

  // Cheerful Jingle Bells synthesizer (Web Audio API, no external files)
  var danceNodes = [], danceEndTimer = null, danceMasterGain = null, dancePlaying = false;
  window.__blueyDanceAudio = { playing: false, ctxState: "uninitialized", notesScheduled: 0 };

  function stopDanceMusic() {
    clearTimeout(danceEndTimer); danceEndTimer = null;
    dancePlaying = false;
    for (var i = 0; i < danceNodes.length; i++) {
      try { danceNodes[i].stop(); } catch (e) {}
      try { danceNodes[i].disconnect(); } catch (e) {}
    }
    danceNodes = [];
    if (danceMasterGain) { try { danceMasterGain.disconnect(); } catch (e) {} danceMasterGain = null; }
    window.__blueyDanceAudio = { playing: false, ctxState: sharedAudioCtx ? sharedAudioCtx.state : "none", notesScheduled: 0, style: null };
  }

  // v3.5: five Christmas dance tunes (Web Audio API, no external files).
  var NOTE_HZ = (function () {
    var names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"], out = {};
    for (var o = 2; o <= 6; o++) for (var i = 0; i < 12; i++) {
      out[names[i] + o] = 440 * Math.pow(2, ((o + 1) * 12 + i - 69) / 12);
    }
    return out;
  })();
  function hz(n) { return typeof n === "number" ? n : (NOTE_HZ[n] || 0); }
  // melodies: [note, beats]; 0 = rest
  var DANCE_TUNES = {
    // 1. Dance Mode: bouncy upbeat happy groove (playful Bluey-style bright synth melody)
    dancemode: { bpm: 146, wave: "triangle", harm: 0.25, bells: "offbeat", bass: ["C3","G2","A2","F2","C3","G2","F2","G2","C3","G2","A2","F2","G2","G2","C3","C3"], melody: [
      ["C5",0.5],["E5",0.5],["G5",0.5],["A5",0.5],["G5",1],["E5",0.5],["D5",0.5],
      ["C5",0.5],["D5",0.5],["E5",0.5],["G5",0.5],["E5",1.5],[null,0.5],
      ["A5",0.5],["G5",0.5],["E5",0.5],["G5",0.5],["A5",0.5],["C6",0.5],["B5",0.5],["A5",0.5],
      ["G5",0.5],["E5",0.5],["D5",0.5],["E5",0.5],["G5",1.5],[null,0.5],
      ["C5",0.5],["E5",0.5],["G5",0.5],["A5",0.5],["C6",1],["A5",0.5],["G5",0.5],
      ["F5",0.5],["A5",0.5],["G5",0.5],["E5",0.5],["D5",1],["G5",1],
      ["C6",0.5],["B5",0.5],["A5",0.5],["G5",0.5],["E5",0.5],["G5",0.5],["A5",0.5],["B5",0.5],
      ["C6",1.5],[null,0.5],["C6",1],[null,1]
    ]},
    // 2. Keepy Uppy Beat: lively springy hop + playful marimba/bell bounce tune
    keepyuppy: { bpm: 158, wave: "sine", harm: 0.35, bells: "every", bass: ["F3","C3","D3","A#2","F3","C3","G3","C3","F3","C3","D3","A#2","C3","C3","F3","F3"], melody: [
      ["F5",0.5],["A5",0.5],["C6",0.5],["A5",0.5],["G5",0.5],["A5",0.5],["F5",1],
      ["D5",0.5],["F5",0.5],["A5",0.5],["G5",0.5],["F5",1],[null,1],
      ["A#5",0.5],["A5",0.5],["G5",0.5],["F5",0.5],["G5",0.5],["A5",0.5],["C6",1],
      ["A5",0.5],["G5",0.5],["F5",0.5],["D5",0.5],["C5",1.5],[null,0.5],
      ["F5",0.5],["A5",0.5],["C6",0.5],["D6",0.5],["C6",0.5],["A5",0.5],["G5",1],
      ["A#5",0.5],["A5",0.5],["G5",0.5],["E5",0.5],["F5",1.5],[null,0.5]
    ]},
    // 3. Grannies Groove: silly wobbly disco party beat!
    grannies: { bpm: 128, wave: "square", harm: 0.22, bells: "offbeat", disco: true, bass: ["G2","G2","C3","D3","G2","G2","D3","G2","C3","C3","G2","E2","A2","D3","G2","G2"], melody: [
      ["G5",0.5],[null,0.25],["G5",0.25],["A5",0.5],["B5",0.5],["D6",0.5],["B5",0.5],["A5",0.5],["G5",0.5],
      ["E5",0.5],["G5",0.5],["A5",0.5],["G5",0.5],["E5",1],[null,1],
      ["C6",0.5],[null,0.25],["C6",0.25],["B5",0.5],["A5",0.5],["G5",0.5],["A5",0.5],["B5",0.5],["G5",0.5],
      ["A5",0.5],["B5",0.5],["A5",0.5],["F#5",0.5],["G5",1.5],[null,0.5],
      ["D6",0.5],["B5",0.5],["G5",0.5],["A5",0.5],["B5",0.5],["C6",0.5],["D6",1],
      ["E6",0.5],["D6",0.5],["B5",0.5],["A5",0.5],["G5",1.5],[null,0.5]
    ]},
    // 4. Freeze Dance: energetic pop-and-freeze xylophone melody with fun freeze pauses!
    freeze: { bpm: 152, wave: "triangle", harm: 0.3, bells: "gallop", bass: ["C3","G2","C3","G2","F2","C3","G2","G2","C3","G2","A2","F2","G2","G2","C3","C3"], melody: [
      ["C5",0.5],["D5",0.5],["E5",0.5],["G5",0.5],["C6",0.5],["G5",0.5],["E5",0.5],["G5",0.5],
      ["A5",0.5],["C6",0.5],[null,2.0],  /* FREEZE! */
      ["G5",0.5],["A5",0.5],["G5",0.5],["E5",0.5],["D5",0.5],["E5",0.5],["G5",0.5],["E5",0.5],
      ["D5",0.5],["C5",0.5],[null,2.0],  /* FREEZE! */
      ["E5",0.5],["G5",0.5],["A5",0.5],["C6",0.5],["B5",0.5],["A5",0.5],["G5",0.5],["E5",0.5],
      ["F5",0.5],["A5",0.5],["G5",0.5],["B5",0.5],["C6",1.5],[null,0.5]
    ]},
    // 5. Sleepytime: cozy starry-night soft sway + gentle dreamy music-box lullaby
    sleepytime: { bpm: 92, wave: "sine", harm: 0.0, bells: "none", musicbox: true, bass: ["C3","G2","A2","E2","F2","C3","G2","G2","C3","G2","A2","F2","G2","G2","C3","C3"], melody: [
      ["E5",1.5],["G5",0.5],["C6",2],["B5",1.5],["A5",0.5],["G5",2],
      ["F5",1.5],["A5",0.5],["G5",1],["E5",1],["D5",3],[null,1],
      ["E5",1.5],["G5",0.5],["C6",1.5],["D6",0.5],["E6",2],["C6",2],
      ["A5",1],["B5",1],["C6",1],["G5",1],["E5",1.5],["D5",0.5],["C5",3],[null,1]
    ]}
  };

  function makeNoiseBuffer(ctx, seconds, decay) {
    var len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate), ch = buf.getChannelData(0);
    for (var s = 0; s < len; s++) ch[s] = (Math.random() * 2 - 1) * Math.exp(-s / (len * decay));
    return buf;
  }
  function bellHit(ctx, master, buf, t, gain, freq) {
    var src = ctx.createBufferSource(); src.buffer = buf;
    var bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.setValueAtTime(freq || 6200, t); bp.Q.setValueAtTime(2.5, t);
    var g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + buf.duration);
    src.connect(bp); bp.connect(g); g.connect(master);
    src.start(t);
    danceNodes.push(src, bp, g);
  }
  function tone(ctx, master, t, dur, freq, type, vol, attack, release) {
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0008, t);
    g.gain.exponentialRampToValueAtTime(vol, t + (attack || 0.018));
    g.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(0.08, dur));
    osc.connect(g); g.connect(master);
    osc.start(t); osc.stop(t + dur + 0.05);
    danceNodes.push(osc, g);
  }

  function startDanceMusic(opts) {
    opts = opts || {};
    stopDanceMusic();
    var ctx = ensureAudioCtx();
    if (!ctx) return false;
    var style = DANCE_TUNES[opts.style] ? opts.style : "dancemode";
    var T = DANCE_TUNES[style];
    try {
      var master = ctx.createGain();
      var vol = typeof opts.gain === "number" ? opts.gain : 0.38;
      if (style === "sleepytime") vol *= 0.85;
      master.gain.setValueAtTime(vol, ctx.currentTime);
      master.connect(ctx.destination);
      danceMasterGain = master;
      dancePlaying = true;

      var beat = 60 / T.bpm;
      var t0 = ctx.currentTime + 0.04;
      var t = t0;
      var melody = T.melody;
      for (var i = 0; i < melody.length; i++) {
        var f = hz(melody[i][0]), dur = melody[i][1] * beat;
        if (f) {
          if (T.musicbox) {
            // music box: bright bell tone with fast attack and long shimmering decay
            tone(ctx, master, t, Math.max(dur * 1.6, 1.1), f, "sine", 0.55, 0.004);
            tone(ctx, master, t, Math.max(dur * 0.9, 0.5), f * 3, "sine", 0.08, 0.003);
          } else if (T.disco) {
            tone(ctx, master, t, dur * 0.85, f, "square", 0.16, 0.01);
            tone(ctx, master, t, dur * 0.9, f, "triangle", 0.42, 0.01);
          } else {
            var osc = ctx.createOscillator(), g = ctx.createGain();
            osc.type = T.wave; osc.frequency.setValueAtTime(f, t);
            if (T.harm) {
              var harm = ctx.createOscillator(), hg = ctx.createGain();
              harm.type = "sine"; harm.frequency.setValueAtTime(f * 2, t); hg.gain.setValueAtTime(T.harm, t);
              harm.connect(hg); hg.connect(g);
              harm.start(t); harm.stop(t + dur + 0.02);
              danceNodes.push(harm, hg);
            }
            g.gain.setValueAtTime(0.001, t);
            g.gain.linearRampToValueAtTime(T.waltz ? 0.5 : 0.65, t + 0.018);
            g.gain.exponentialRampToValueAtTime(0.001, t + Math.max(0.12, dur * 0.92));
            osc.connect(g); g.connect(master);
            osc.start(t); osc.stop(t + dur + 0.02);
            danceNodes.push(osc, g);
          }
        }
        t += dur;
      }
      var totalBeats = (t - t0) / beat;

      // accompaniment
      if (T.waltz) {
        // oom-pah-pah: bass on beat 1, soft chords on beats 2 and 3
        var chords = { C3: ["E4", "G4"], F3: ["A4", "C5"], G3: ["D4", "G4"] };
        var bars = Math.ceil(totalBeats / 3);
        for (var w = 0; w < bars; w++) {
          var root = T.bass[w % T.bass.length], bt = t0 + w * 3 * beat;
          tone(ctx, master, bt, beat * 0.95, hz(root), "sine", 0.42, 0.02);
          for (var c = 1; c <= 2; c++) {
            var ch = chords[root] || chords.C3;
            for (var q = 0; q < ch.length; q++) tone(ctx, master, bt + c * beat, beat * 0.6, hz(ch[q]), "triangle", 0.1, 0.01);
          }
        }
      } else if (T.disco) {
        // disco bass: octave bounce on eighth notes + hi-hat/clap pattern
        var roots = ["C2", "C2", "F2", "C2", "G2", "G2", "C2", "C2"];
        var eighths = Math.floor(totalBeats * 2);
        for (var e = 0; e < eighths; e++) {
          var r = roots[Math.floor(e / 8) % roots.length];
          var bf = hz(r) * (e % 2 ? 2 : 1);
          tone(ctx, master, t0 + e * beat / 2, beat * 0.42, bf, "sawtooth", 0.2, 0.006);
        }
        var hat = makeNoiseBuffer(ctx, 0.05, 0.25), clap = makeNoiseBuffer(ctx, 0.12, 0.3);
        for (var hb = 0; hb < Math.floor(totalBeats); hb++) {
          bellHit(ctx, master, hat, t0 + (hb + 0.5) * beat, 0.16, 8000);
          if (hb % 2 === 1) bellHit(ctx, master, clap, t0 + hb * beat, 0.22, 1800);
        }
      } else if (T.gallop) {
        var groots = ["C3", "C3", "G3", "G3", "F3", "G3", "C3", "G3"];
        for (var gb = 0; gb < Math.floor(totalBeats); gb++) {
          var gr = groots[Math.floor(gb / 2) % groots.length];
          tone(ctx, master, t0 + gb * beat, beat * 0.35, hz(gr), "triangle", 0.3, 0.01);
          tone(ctx, master, t0 + (gb + 0.5) * beat, beat * 0.25, hz(gr) * 1.5, "triangle", 0.16, 0.008);
        }
      } else if (T.bass && T.bass.length) {
        var barLen = T.musicbox ? 3 : 4;
        var nb = Math.ceil(totalBeats / barLen);
        for (var b = 0; b < nb; b++) {
          var btf = t0 + b * barLen * beat;
          tone(ctx, master, btf, barLen * beat * 0.9, hz(T.bass[b % T.bass.length]), "sine", T.musicbox ? 0.16 : 0.32, 0.03);
          if (T.musicbox) { // gentle harp-like chord tones
            var rootName = T.bass[b % T.bass.length];
            var third = rootName === "F3" ? "A4" : rootName === "G3" ? "B4" : "E4";
            tone(ctx, master, btf + beat, beat * 1.4, hz(third), "sine", 0.1, 0.005);
            tone(ctx, master, btf + 2 * beat, beat * 1.4, hz(rootName) * 3, "sine", 0.08, 0.005);
          }
        }
      }

      // sleigh-bell shimmer
      if (T.bells !== "none") {
        var noiseBuf = makeNoiseBuffer(ctx, 0.07, 0.35);
        if (T.bells === "gallop") {
          for (var sb = 0; sb < Math.floor(totalBeats * 2); sb++) {
            var pos = sb % 2;
            bellHit(ctx, master, noiseBuf, t0 + sb * beat / 2, pos ? 0.2 : 0.12, 6400);
          }
        } else {
          for (var s2 = 0; s2 < Math.round(totalBeats); s2++) {
            if (T.bells === "offbeat") bellHit(ctx, master, noiseBuf, t0 + (s2 + 0.5) * beat, 0.14, 7000);
            else bellHit(ctx, master, noiseBuf, t0 + s2 * beat, s2 % 2 === 0 ? 0.22 : 0.12, 6200);
          }
        }
      }

      var totalMs = Math.ceil((t - t0) * 1000) + 150;
      window.__blueyDanceAudio = { playing: true, ctxState: ctx.state, notesScheduled: melody.length, style: style, durationMs: totalMs };
      danceEndTimer = setTimeout(function () {
        stopDanceMusic();
        if (opts.onEnded) opts.onEnded();
      }, totalMs);
      return true;
    } catch (e) {
      console.warn("Dance music error:", e);
      stopDanceMusic();
      return false;
    }
  }

  function unlockAudio() {
    primeSpeech();
    ensureAudioCtx();
    if (ttsUnlocked) return;
    try {
      // Unlock the SAME <audio> element that later plays Santa's online voice, by playing a
      // silent clip inside the tap. Never touch it while Santa's voice is playing or loading.
      if (!ttsAudio) ttsAudio = new Audio();
      if (ttsAudio.src && ttsAudio.src.indexOf("data:audio/wav") !== 0) { ttsAudio.muted = false; ttsUnlocked = true; return; }
      if (unlockPending && ttsAudio.src.indexOf("data:audio/wav") === 0) return;   // silent unlock already running
      ttsAudio.src = SILENT_WAV; ttsAudio.referrerPolicy = "no-referrer";
      ttsAudio.muted = true;
      unlockPending = true;
      var p = ttsAudio.play();
      if (p && p.then) p.then(function () {
        unlockPending = false;
        if (ttsAudio.src.indexOf("data:audio/wav") === 0) ttsAudio.pause();
        ttsAudio.muted = false; ttsUnlocked = true;
      }).catch(function () { unlockPending = false; ttsAudio.muted = false; });
      else { unlockPending = false; ttsAudio.muted = false; ttsUnlocked = true; }
    } catch (e) {}
  }

  function ttsLang(lang) {
    var l = String(lang || "en").replace("_", "-");
    var base = l.split("-")[0].toLowerCase();
    if (base === "zh") return /tw|hk|hant/i.test(l) ? "zh-TW" : "zh-CN";
    if (base === "pt") return /pt/i.test(l) && /pt-/i.test(l) ? "pt-PT" : "pt";
    if (base === "fil") return "tl";
    return base;
  }

  function splitChunks(text, max) {
    var t = String(text).replace(/\s+/g, " ").trim();
    var out = [];
    while (t.length > max) {
      var cut = -1;
      var seps = [". ", "! ", "? ", "। ", ", ", "; ", ": ", " "];
      for (var i = 0; i < seps.length && cut < 0; i++) {
        var idx = t.lastIndexOf(seps[i], max);
        if (idx > max * 0.3) cut = idx + seps[i].length - 1;
      }
      if (cut < 0) cut = max;
      out.push(t.slice(0, cut).trim());
      t = t.slice(cut).trim();
    }
    if (t) out.push(t);
    return out;
  }

  function ttsUrl(chunk, lang) {
    return "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=" + encodeURIComponent(ttsLang(lang)) + "&q=" + encodeURIComponent(chunk);
  }

  // Make the (female) Google online voice sound like an older man: play slower with pitch kept
  // tied to speed (preservesPitch = false), so it becomes deeper. Depth slider controls how deep.
  // Lively, bright Bluey playback rate for online fallback voice (no slow/deep Santa shift)
  function onlineRate() {
    return 1.02;
  }
  function applyBrightVoice(a) {
    try {
      a.preservesPitch = true;
      a.webkitPreservesPitch = true;
      a.mozPreservesPitch = true;
      a.playbackRate = onlineRate();
      a.defaultPlaybackRate = onlineRate();
    } catch (e) {}
  }

  // Free online voice (Google Translate) for languages with no installed voice, e.g. Tamil.
  function speakOnline(text, lang, token, begin, finish, fallbackLocal) {
    var chunks = splitChunks(text, 180);
    if (!ttsAudio) ttsAudio = new Audio();
    ttsAudio.referrerPolicy = "no-referrer";   // Google's TTS endpoint returns 404 when a Referer header is sent
    var idx = 0;
    function fail(reason) {
      if (token !== speakToken) return;
      console.warn("Online voice failed:", reason);
      try { ttsAudio.pause(); } catch (e) {}
      if (fallbackLocal) fallbackLocal(); else { begin(); setTimeout(finish, Math.min(8000, 1200 + text.length * 55)); }
    }
    var watchStart = null, watchEnd = null;
    function clearWatch() { clearTimeout(watchStart); clearTimeout(watchEnd); }
    var chunkStarted = false;
    function next() {
      if (token !== speakToken) return;
      clearWatch();
      if (idx >= chunks.length) { finish(); return; }
      var chunk = chunks[idx++];
      var url = ttsUrl(chunk, lang);
      chunkStarted = false;
      ttsAudio.onplaying = function () { chunkStarted = true; clearTimeout(watchStart); begin(); };
      ttsAudio.onended = next;
      ttsAudio.onerror = function () { clearWatch(); fail("audio error"); };
      applyBrightVoice(ttsAudio);
      ttsAudio.muted = false;
      try { ttsAudio.volume = 1; } catch (e) {}
      ttsAudio.src = url;
      watchStart = setTimeout(function () {
        if (token !== speakToken || chunkStarted) return;
        if (!ttsAudio.paused && ttsAudio.currentTime > 0) { chunkStarted = true; begin(); return; }
        fail("playback did not start");
      }, 4000);
      watchEnd = setTimeout(function () {
        if (token !== speakToken) return;
        if (ttsAudio.ended || ttsAudio.paused) next();
        else watchEnd = setTimeout(function () { if (token === speakToken) next(); }, 8000);
      }, 3000 + chunk.length * 130);
      var p = ttsAudio.play();
      if (p && p.catch) p.catch(function (e) { clearWatch(); fail(e && e.name); });
    }
    var origFinish = finish;
    finish = function () { clearWatch(); origFinish(); };
    next();
  }

  function speakLocal(text, lang, token, begin, finish, allowOnlineFallback) {
    if (!window.speechSynthesis) {
      if (allowOnlineFallback) { speakOnline(text, lang, token, begin, finish, null); return; }
      begin(); setTimeout(finish, Math.min(8000, 1200 + text.length * 55)); return;
    }
    var u = new SpeechSynthesisUtterance(text);
    var v = pickBrightVoice(lang);
    if (v) u.voice = v;
    if (lang) u.lang = v ? v.lang : lang;
    u.pitch = settings.pitch;
    u.rate = 1.02;
    u.volume = 1;
    var started = false;
    var keepAlive = null, safety = null, safety2 = null;
    function end() { clearInterval(keepAlive); clearTimeout(safety); clearTimeout(safety2); finish(); }
    u.onstart = function () { started = true; begin(); };
    u.onend = end;
    u.onerror = function (ev) {
      var e = ev && ev.error;
      if (e === "interrupted" || e === "canceled") { end(); return; }
      if (allowOnlineFallback && !started) { clearInterval(keepAlive); clearTimeout(safety); clearTimeout(safety2); if (typeof allowOnlineFallback === "function") allowOnlineFallback(); else speakOnline(text, lang, token, begin, finish, null); return; }
      begin();
      setTimeout(end, Math.min(8000, 1200 + text.length * 55));
    };
    keepAlive = setInterval(function () { try { if (speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } } catch (e) {} }, 9000);
    safety = setTimeout(function () {
      if (!started && allowOnlineFallback) {
        try { speechSynthesis.cancel(); } catch (e) {}
        clearInterval(keepAlive); clearTimeout(safety2);
        if (typeof allowOnlineFallback === "function") allowOnlineFallback(); else speakOnline(text, lang, token, begin, finish, null);
        return;
      }
      begin();
      if (!speechSynthesis.speaking) end();
    }, 2500);
    safety2 = setTimeout(end, Math.min(60000, 4000 + text.length * 160));
    try { speechSynthesis.cancel(); } catch (e) {}
    if (IS_IOS) {
      // iPhone/iPad: speaking in the same tick as cancel() is sometimes dropped silently.
      setTimeout(function () { if (token === speakToken) { try { speechSynthesis.speak(u); } catch (e) {} } }, 80);
    } else {
      speechSynthesis.speak(u);
    }
  }


  // ---------- Gemini native voice (bright, cheerful Bluey) ----------
  // Uses the same free Gemini key. Returns 16-bit PCM (or WAV), played as a WAV blob on ttsAudio.
  var TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"];
  var TTS_VOICE = "Leda";   // bright, youthful, cheerful voice for Bluey
  var geminiTtsBlockedUntil = 0;
  var ttsModelBlockedUntil = {};
  var lastBlobUrl = null;
  function b64ToBytes(b64) {
    var bin = atob(b64), len = bin.length, out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function pcmToWavBlob(pcm, rate) {
    var buf = new ArrayBuffer(44 + pcm.length), v = new DataView(buf);
    function str(o, t) { for (var i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); }
    str(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); str(8, "WAVE");
    str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, "data"); v.setUint32(40, pcm.length, true);
    new Uint8Array(buf, 44).set(pcm);
    return new Blob([buf], { type: "audio/wav" });
  }
  function audioBlobFromInline(inline) {
    var bytes = b64ToBytes(inline.data);
    var mime = inline.mimeType || inline.mime_type || "";
    var isWav = bytes.length > 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
    if (isWav || /wav/i.test(mime)) return new Blob([bytes], { type: "audio/wav" });
    var m = /rate=(\d+)/i.exec(mime);
    return pcmToWavBlob(bytes, m ? parseInt(m[1], 10) : 24000);
  }
  function fetchGeminiTts(text) {
    var body = {
      contents: [{ parts: [{ text: "Read the following aloud as Bluey, a cheerful, bright, playful, energetic cartoon puppy talking warmly to a young child (do not add extra words, speak only the text after the colon):\n" + text }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } } } }
    };
    var saw429 = false, triedAny = false;
    function attempt(i) {
      if (i >= TTS_MODELS.length) {
        if (saw429 && triedAny) geminiTtsBlockedUntil = Date.now() + 90000;
        return Promise.reject(new Error("No Gemini voice model worked"));
      }
      var model = TTS_MODELS[i];
      if (ttsModelBlockedUntil[model] && Date.now() < ttsModelBlockedUntil[model]) return attempt(i + 1);
      triedAny = true;
      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 6000) : null;
      return fetch(API_BASE + encodeURIComponent(model) + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": settings.key },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) {
        clearTimeout(timer);
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) {
            if (res.status === 429) { saw429 = true; ttsModelBlockedUntil[model] = Date.now() + 90000; }
            return attempt(i + 1);
          }
          var parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
          for (var k = 0; k < parts.length; k++) {
            var inl = parts[k].inlineData || parts[k].inline_data;
            if (inl && inl.data) { var blob = audioBlobFromInline(inl); blob.model = model; return blob; }
          }
          return attempt(i + 1);
        });
      }, function () { clearTimeout(timer); return attempt(i + 1); });
    }
    return attempt(0);
  }
  function useGeminiVoice() {
    return !!settings.key && settings.onlineVoice !== "never" && settings.onlineVoice !== "device" &&
      (settings.onlineVoice === "gemini" || settings.onlineVoice === "auto" || settings.onlineVoice === "always") &&
      Date.now() > geminiTtsBlockedUntil && typeof Blob !== "undefined" && window.URL && URL.createObjectURL;
  }
  // Play a Gemini WAV blob on the unlocked audio element. fallback() is called if playback fails.
  function playBlob(blob, text, token, begin, finish, fallback) {
    if (!ttsAudio) ttsAudio = new Audio();
    if (lastBlobUrl) { try { URL.revokeObjectURL(lastBlobUrl); } catch (e) {} lastBlobUrl = null; }
    var url = URL.createObjectURL(blob);
    lastBlobUrl = url;
    var started = false, done = false, w1 = null, w2 = null;
    function cleanup() { clearTimeout(w1); clearTimeout(w2); }
    function fail(reason) {
      if (done || token !== speakToken) return;
      done = true; cleanup();
      console.warn("Gemini voice playback failed:", reason);
      try { ttsAudio.pause(); } catch (e) {}
      fallback();
    }
    function end() { if (done || token !== speakToken) return; done = true; cleanup(); finish(); }
    ttsAudio.onplaying = function () { started = true; clearTimeout(w1); begin(); };
    ttsAudio.onended = end;
    ttsAudio.onerror = function () { fail("audio error"); };
    try {
      ttsAudio.preservesPitch = true; ttsAudio.webkitPreservesPitch = true; ttsAudio.mozPreservesPitch = true;
      ttsAudio.playbackRate = 1.0; ttsAudio.defaultPlaybackRate = 1.0;
    } catch (e) {}
    ttsAudio.muted = false;
    try { ttsAudio.volume = 1; } catch (e) {}
    ttsAudio.src = url;
    w1 = setTimeout(function () {
      if (started || token !== speakToken) return;
      if (!ttsAudio.paused && ttsAudio.currentTime > 0) { started = true; begin(); return; }
      fail("playback did not start");
    }, 4000);
    w2 = setTimeout(function () { if (token === speakToken && (ttsAudio.ended || ttsAudio.paused)) end(); }, 4000 + text.length * 160);
    var p = ttsAudio.play();
    if (p && p.catch) p.catch(function (e) { fail(e && e.name); });
    window.__blueyLastVoice = { engine: blob.engine || "gemini", model: blob.model, speaker: blob.speaker, type: blob.type, size: blob.size };
  }
  function speakGemini(text, lang, token, begin, finish, fallback) {
    fetchGeminiTts(text).then(function (blob) {
      if (token !== speakToken) return;
      playBlob(blob, text, token, begin, finish, fallback);
    }, function (err) {
      if (token !== speakToken) return;
      console.warn("Gemini voice failed:", err && err.message);
      fallback();
    });
  }


  // ---------- v4.4: Sarvam AI voice (Bulbul v3, bright young-girl speakers) ----------
  var SARVAM_URL = "https://api.sarvam.ai/text-to-speech";
  var SARVAM_MODEL = "bulbul:v3";
  var SARVAM_PITCH = 0.25;   // slightly higher -> younger, brighter girl sound (tested clean, no distortion)
  var SARVAM_PACE = 1.06;    // a touch livelier
  var SARVAM_LANGS = { ta: "ta-IN", en: "en-IN", hi: "hi-IN", te: "te-IN", ml: "ml-IN", kn: "kn-IN", bn: "bn-IN", mr: "mr-IN", gu: "gu-IN", pa: "pa-IN", od: "od-IN", or: "od-IN" };
  var sarvamBlockedUntil = 0;
  function sarvamLangFor(lang, text) {
    var l = String(lang || "").replace("_", "-").trim().toLowerCase();
    if (!l || l === "auto") l = (settings.lang && settings.lang !== "auto") ? String(settings.lang).toLowerCase() : "";
    if (l) {
      var base = l.split("-")[0];
      return SARVAM_LANGS[base] || "";
    }
    var t = String(text || "");
    if (/[\u0B80-\u0BFF]/.test(t)) return "ta-IN";
    if (/[\u0900-\u097F]/.test(t)) return "hi-IN";
    if (/[\u0980-\u09FF]/.test(t)) return "bn-IN";
    if (/[\u0A00-\u0A7F]/.test(t)) return "pa-IN";
    if (/[\u0A80-\u0AFF]/.test(t)) return "gu-IN";
    if (/[\u0B00-\u0B7F]/.test(t)) return "od-IN";
    if (/[\u0C00-\u0C7F]/.test(t)) return "te-IN";
    if (/[\u0C80-\u0CFF]/.test(t)) return "kn-IN";
    if (/[\u0D00-\u0D7F]/.test(t)) return "ml-IN";
    if (/[A-Za-z]/.test(t)) return "en-IN";
    return "";
  }
  function useSarvamVoice(lang, text) {
    return !!settings.sarvamKey && settings.onlineVoice !== "never" && settings.onlineVoice !== "device" &&
      Date.now() > sarvamBlockedUntil && !!sarvamLangFor(lang, text) &&
      typeof Blob !== "undefined" && window.URL && URL.createObjectURL && typeof fetch === "function";
  }
  function sarvamErrorText(status, data, raw) {
    var msg = "";
    if (data && data.error) msg = typeof data.error === "string" ? data.error : (data.error.message || "");
    else if (data && data.detail) msg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    else if (data && data.message) msg = data.message;
    if (!msg && raw) msg = String(raw).slice(0, 200);
    return "HTTP " + status + (msg ? ": " + msg : "");
  }
  function fetchSarvamChunk(text, slang, speaker, key) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 8000) : null;
    return fetch(SARVAM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": key },
      body: JSON.stringify({ text: text, target_language_code: slang, model: SARVAM_MODEL, speaker: speaker, pitch: SARVAM_PITCH, pace: SARVAM_PACE }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      return res.text().then(function (raw) {
        var data = null; try { data = JSON.parse(raw); } catch (e) {}
        if (!res.ok) {
          var err = new Error(sarvamErrorText(res.status, data, raw));
          err.status = res.status;
          if (res.status === 429) sarvamBlockedUntil = Date.now() + 60000;
          throw err;
        }
        var b64 = data && data.audios && data.audios[0];
        if (!b64) throw new Error("Sarvam returned no audio");
        var blob = new Blob([b64ToBytes(b64)], { type: "audio/wav" });
        blob.engine = "sarvam"; blob.model = SARVAM_MODEL; blob.speaker = speaker;
        return blob;
      });
    }, function (e) {
      clearTimeout(timer);
      throw new Error(e && e.name === "AbortError" ? "Sarvam took too long (over 8 seconds)" : "Could not reach Sarvam (" + ((e && e.message) || "network error") + ")");
    });
  }
  function concatWavBlobs(blobs) {
    if (blobs.length === 1) return Promise.resolve(blobs[0]);
    return Promise.all(blobs.map(function (b) { return b.arrayBuffer(); })).then(function (bufs) {
      function dataRange(buf) {
        var v = new DataView(buf), off = 12;
        while (off + 8 <= buf.byteLength) {
          var id = String.fromCharCode(v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3));
          var size = v.getUint32(off + 4, true);
          if (id === "data") return { start: off + 8, size: Math.min(size, buf.byteLength - off - 8) };
          off += 8 + size + (size & 1);
        }
        return { start: 44, size: buf.byteLength - 44 };
      }
      var ranges = bufs.map(dataRange);
      var total = ranges.reduce(function (a, r) { return a + r.size; }, 0);
      var headLen = ranges[0].start;
      var out = new Uint8Array(headLen + total);
      out.set(new Uint8Array(bufs[0], 0, headLen), 0);
      var hv = new DataView(out.buffer);
      hv.setUint32(4, headLen + total - 8, true);
      hv.setUint32(headLen - 4, total, true);
      var pos = headLen;
      bufs.forEach(function (b, i) { out.set(new Uint8Array(b, ranges[i].start, ranges[i].size), pos); pos += ranges[i].size; });
      var blob = new Blob([out], { type: "audio/wav" });
      blob.engine = "sarvam"; blob.model = blobs[0].model; blob.speaker = blobs[0].speaker;
      return blob;
    });
  }
  function fetchSarvamTts(text, lang, speakerOverride, keyOverride) {
    var slang = sarvamLangFor(lang, text) || "en-IN";
    var speaker = speakerOverride || settings.sarvamSpeaker || "kavitha";
    var key = keyOverride || settings.sarvamKey;
    var chunks = splitChunks(text, 450);
    return chunks.reduce(function (p, ch) {
      return p.then(function (acc) { return fetchSarvamChunk(ch, slang, speaker, key).then(function (b) { acc.push(b); return acc; }); });
    }, Promise.resolve([])).then(concatWavBlobs);
  }
  function speakSarvam(text, lang, token, begin, finish, fallback) {
    fetchSarvamTts(text, lang).then(function (blob) {
      if (token !== speakToken) return;
      playBlob(blob, text, token, begin, finish, fallback);
    }, function (err) {
      if (token !== speakToken) return;
      console.warn("Sarvam voice failed:", err && err.message);
      window.__blueySarvamError = err && err.message;
      fallback();
    });
  }

  function speak(text, lang, onStart, onEnd) {
    var token = ++speakToken;
    var startedFlag = false, endedFlag = false;
    function begin() { if (startedFlag || token !== speakToken) return; startedFlag = true; onStart && onStart(); }
    function finish() { if (endedFlag || token !== speakToken) return; endedFlag = true; onEnd && onEnd(); emit("bluey:speakend", text); }
    if (!settings.voiceOn || !text) {
      begin();
      setTimeout(finish, Math.min(8000, 1200 + (text ? text.length : 0) * 55));
      return;
    }
    var v = lang ? pickBrightVoice(lang) : null;
    var useOnline = settings.onlineVoice === "always" || (settings.onlineVoice !== "never" && lang && !v);
    // If both voices fail, show subtitles only (with a short talking animation).
    function subtitlesOnly() { begin(); setTimeout(finish, Math.min(8000, 1200 + text.length * 55)); }
    var onlineTried = false, localTried = false;
    function tryOnline() {
      if (token !== speakToken) return;
      if (onlineTried || settings.onlineVoice === "never") { if (!localTried) tryLocal(); else subtitlesOnly(); return; }
      onlineTried = true;
      speakOnline(text, lang, token, begin, finish, tryLocal);
    }
    function tryLocal() {
      if (token !== speakToken) return;
      if (localTried || !window.speechSynthesis) { if (!onlineTried && settings.onlineVoice !== "never") tryOnline(); else subtitlesOnly(); return; }
      localTried = true;
      speakLocal(text, lang, token, begin, finish, function () { if (!onlineTried) tryOnline(); else subtitlesOnly(); });
    }
    function geminiOrFallback() {
      if (token !== speakToken) return;
      if (useGeminiVoice()) {
        window.__blueyLastVoice = { engine: "gemini-pending" };
        speakGemini(text, lang, token, begin, finish, function () { if (useOnline) tryOnline(); else tryLocal(); });
      } else if (useOnline) tryOnline(); else tryLocal();
    }
    if (useSarvamVoice(lang, text)) {
      window.__blueyLastVoice = { engine: "sarvam-pending" };
      speakSarvam(text, lang, token, begin, finish, geminiOrFallback);
    } else geminiOrFallback();
    // Last-resort watchdog: never leave the turn stuck (busy) if no voice ever reports the end.
    var hardMax = Math.min(90000, 12000 + text.length * 220);
    setTimeout(function () { if (token === speakToken && !endedFlag) { console.warn("Speech watchdog: ending turn"); finish(); } }, hardMax);
  }

  function stopSpeaking() {
    speakToken++;
    emit("bluey:stop");
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) {}
    try {
      if (ttsAudio) {
        ttsAudio.onended = null;
        var silent = ttsAudio.src && ttsAudio.src.indexOf("data:audio/wav") === 0;
        // Never cut off the silent "unlock" clip that a tap just started: on iPhone/iPad that
        // would cancel the permission and Santa's voice would be blocked after the Gemini reply.
        if (!silent) ttsAudio.pause();
        ttsAudio.muted = false;
      }
    } catch (e) {}
    setState("idle");
    clearAction();
    setStatus(idleStatus());
    stopDanceMusic();
    emit("bluey:danceend");
    // speechSynthesis.cancel() above also cancels the silent priming utterance; if we are still
    // inside the user's tap, unlock again so the later reply is allowed to speak.
    if (inGesture()) { speechPrimed = false; unlockAudio(); }
  }

  // Modern iPadOS reports "Macintosh" in the UA; detect it via touch points. Chrome on iOS always includes "CriOS".
  var IS_IOS_CHROME = /CriOS/i.test(navigator.userAgent);
  var IS_IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && (navigator.maxTouchPoints || 0) > 1) ||
               (/iP(hone|ad|od)/.test(navigator.platform || ""));
  ["pointerdown", "touchend", "touchstart", "keydown", "mousedown", "click"].forEach(function (ev) {
    window.addEventListener(ev, function () { lastGestureAt = Date.now(); unlockAudio(); }, { passive: true, capture: true });
  });

  function getSR() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  function hasMediaRecorder() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof window.MediaRecorder !== "undefined");
  }
  function idleStatus() {
    return (getSR() || hasMediaRecorder()) ? "Tap the mic to talk to Bluey" : "Type a message to Bluey below";
  }

  // ---------- main turn ----------
  var busy = false;
  var turnToken = 0;
  var busyWatchdog = null;

  function beginTurn() {
    var myTurn = ++turnToken;
    busy = true;
    clearTimeout(busyWatchdog);
    busyWatchdog = setTimeout(function () {
      if (myTurn === turnToken && busy) {
        console.warn("Turn watchdog: resetting busy state");
        busy = false;
        if (state === "thinking" || state === "talking") setState("idle");
        setStatus(idleStatus());
      }
    }, 30000);
    return myTurn;
  }

  function finishTurn(myTurn) {
    if (myTurn !== turnToken) return;
    clearTimeout(busyWatchdog);
    busyWatchdog = null;
    busy = false;
  }

  function deliverBlueyReply(out, userHistText, myTurn) {
    if (myTurn !== turnToken) return;
    if (out.heard) showHeard(out.heard);
    history.push({ role: "user", text: userHistText || out.heard || "(spoken message)" });
    history.push({ role: "model", text: JSON.stringify({ reply: out.reply, lang: out.lang, action: out.action }) });
    if (history.length > 16) history = history.slice(-16);
    // Show Santa's reply immediately (never wait for TTS audio download)
    showReply(out.reply, false);
    var speakLang = out.lang || (settings.lang !== "auto" ? settings.lang : "");
    var actionDone = false;
    setStatus("Bluey is talking...");
    speak(out.reply, speakLang,
      function () {
        if (myTurn !== turnToken) return;
        setState("talking");
        if (!actionDone) { actionDone = true; playAction(out.action, { soft: true }); }
      },
      function () {
        if (myTurn !== turnToken) return;
        setState("idle");
        finishTurn(myTurn);
        if (handsFree) { setStatus("Hands-free ON. Listening..."); scheduleRestart(500); }
        else setStatus(idleStatus());
      });
  }

  function handleTurnError(err, myTurn) {
    if (myTurn !== turnToken) return;
    console.warn("Gemini error:", err && err.message);
    setState("idle");
    finishTurn(myTurn);
    showReply(friendlyError(err), true);
    if (err && err.badKey) {
      if (handsFree) turnOffHandsFree();
      setStatus("Gemini key not accepted. Tap the gear ⚙️ to check it.");
      return;
    }
    if (handsFree) { setStatus("Hands-free ON. Listening..."); scheduleRestart(1500); }
    else setStatus(idleStatus());
  }

  // source: "typed" (user pressed send), "voice" (user tapped the mic), "handsfree" (automatic listening)
  function handleUserText(text, source) {
    text = String(text || "").trim();
    source = source || "typed";
    if (!text) { setState("idle"); setStatus(idleStatus()); return; }
    if (!settings.key) {
      showHeard(text);
      showReply("Please paste your free Gemini API key in Settings (tap the gear ⚙️ at the top right) so Bluey can reply.", true);
      setState("idle");
      if (handsFree) turnOffHandsFree();
      setStatus("Tap the gear ⚙️ at the top right to paste your Gemini key");
      return;
    }
    var myTurn = beginTurn();
    stopRecognition();   // don't let the mic hear Santa himself
    stopDanceMusic();
    showHeard(text);
    setState("thinking");
    setStatus("Bluey is thinking...");
    callGemini(text).then(function (out) {
      deliverBlueyReply(out, text, myTurn);
    }).catch(function (err) {
      handleTurnError(err, myTurn);
    });
  }

  function handleUserAudio(base64Audio, mimeType, source) {
    source = source || "voice";
    if (!base64Audio) { setState("idle"); setStatus(idleStatus()); return; }
    if (!settings.key) {
      showReply("Please paste your free Gemini API key in Settings (tap the gear ⚙️ at the top right) so Bluey can hear and reply.", true);
      setState("idle");
      if (handsFree) turnOffHandsFree();
      setStatus("Tap the gear ⚙️ at the top right to paste your Gemini key");
      return;
    }
    var myTurn = beginTurn();
    stopRecognition();
    stopDanceMusic();
    showHeard("🎤 (listening to your voice...)");
    setState("thinking");
    setStatus("Bluey is thinking...");
    callGeminiAudio(base64Audio, mimeType).then(function (out) {
      deliverBlueyReply(out, out.heard || "(spoken message)", myTurn);
    }).catch(function (err) {
      handleTurnError(err, myTurn);
    });
  }

  // ---------- speech recognition + MediaRecorder fallback + hands-free ----------
  var recog = null, listening = false;
  var preferMediaRecorder = IS_IOS_CHROME;
  var mediaRecorder = null, mediaStream = null, mediaChunks = [], mediaSilenceTimer = null, mediaMaxTimer = null, mediaSourceNode = null;
  var mediaSendOnStop = true, mediaCaptureHandsFree = false;
  var handsFree = false;
  var hfBtn = $("handsFreeBtn"), hfState = $("hfState");
  var restartTimer = null;

  function recognitionLang() {
    if (settings.lang !== "auto") return settings.lang;
    return navigator.language || "en-US";
  }

  function updateHandsFreeUI() {
    hfBtn.classList.toggle("on", handsFree);
    hfBtn.setAttribute("aria-pressed", handsFree ? "true" : "false");
    hfState.textContent = handsFree ? "ON" : "OFF";
  }

  function canListen() {
    if (!getSR() && !hasMediaRecorder()) {
      showReply("Sorry, this browser can't listen to the microphone. You can still type your message to Bluey below!", true);
      typeInput.focus();
      return false;
    }
    if (location.protocol === "file:") {
      showReply("The microphone only works when the page is opened over https:// or http://localhost.", true);
      return false;
    }
    return true;
  }

  var iosNoSpeechCount = 0;
  function scheduleRestart(delay) {
    if (!handsFree) return;
    if (IS_IOS || IS_IOS_CHROME) {
      // iPhone/iPad: never automatically reopen the microphone (it can re-trigger the mic prompt).
      handsFree = false;
      updateHandsFreeUI();
      if (!busy) setStatus("Tap the mic to talk to Bluey");
      return;
    }
    clearTimeout(restartTimer);
    restartTimer = setTimeout(function () {
      if (handsFree && !busy && !listening) beginVoiceCapture();
    }, delay || 350);
  }

  // v4.3: keep ONE microphone stream for the whole session. On iPad/iPhone, stopping the
  // tracks and asking getUserMedia again makes the browser show the mic prompt every turn.
  // Between turns we only mute the tracks (track.enabled = false).
  var cachedMicStream = null;
  var micRequestPending = false;
  function micStreamLive(stream) {
    if (!stream) return false;
    try {
      var tracks = stream.getTracks();
      if (!tracks.length) return false;
      for (var i = 0; i < tracks.length; i++) if (tracks[i].readyState !== "live") return false;
      return true;
    } catch (e) { return false; }
  }
  function setMicTracksEnabled(on) {
    if (!cachedMicStream) return;
    try {
      var tracks = cachedMicStream.getTracks();
      for (var i = 0; i < tracks.length; i++) { try { tracks[i].enabled = !!on; } catch (e) {} }
    } catch (e) {}
  }
  function getMicStream() {
    if (micStreamLive(cachedMicStream)) {
      setMicTracksEnabled(true);
      return Promise.resolve(cachedMicStream);
    }
    if (cachedMicStream) {
      try { cachedMicStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
      cachedMicStream = null;
    }
    micRequestPending = true;
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      micRequestPending = false;
      cachedMicStream = stream;
      return stream;
    }, function (err) { micRequestPending = false; throw err; });
  }
  function releaseMediaStream() {
    clearInterval(mediaSilenceTimer); mediaSilenceTimer = null;
    clearTimeout(mediaMaxTimer); mediaMaxTimer = null;
    if (mediaSourceNode) { try { mediaSourceNode.disconnect(); } catch (e) {} mediaSourceNode = null; }
    // Mute (do NOT stop) so the next tap reuses the same permission without a new prompt.
    setMicTracksEnabled(false);
    mediaStream = null;
  }
  window.addEventListener("pagehide", function () {
    if (cachedMicStream) { try { cachedMicStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {} cachedMicStream = null; }
  });

  function stopAudioCapture(sendAudio) {
    mediaSendOnStop = !!sendAudio;
    clearInterval(mediaSilenceTimer); mediaSilenceTimer = null;
    clearTimeout(mediaMaxTimer); mediaMaxTimer = null;
    if (mediaRecorder && mediaRecorder.state && mediaRecorder.state !== "inactive") {
      try { mediaRecorder.stop(); } catch (e) { releaseMediaStream(); }
    } else {
      releaseMediaStream();
      listening = false;
      micBtn.classList.remove("listening");
    }
  }

  function pickRecorderMime() {
    if (typeof window.MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
    var list = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return "";
  }

  function startAudioCapture(wasHandsFree) {
    if (busy || listening) return;
    if (!hasMediaRecorder()) {
      showReply("Couldn't start voice capture in this browser. Please type your message to Bluey below!", true);
      setState("idle");
      setStatus(idleStatus());
      return;
    }
    mediaCaptureHandsFree = !!wasHandsFree;
    mediaSendOnStop = true;
    mediaChunks = [];
    setState("listening");
    setStatus("Starting microphone...");
    if (micRequestPending) return;
    getMicStream().then(function (stream) {
      if (busy) {
        setMicTracksEnabled(false);
        setState("idle");
        return;
      }
      mediaStream = stream;
      var mime = pickRecorderMime();
      try {
        mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      } catch (e) {
        mediaRecorder = new MediaRecorder(stream);
        mime = mediaRecorder.mimeType || "";
      }
      mediaChunks = [];
      mediaRecorder.ondataavailable = function (ev) {
        if (ev.data && ev.data.size > 0) mediaChunks.push(ev.data);
      };
      mediaRecorder.onstop = function () {
        var chunks = mediaChunks.slice();
        var shouldSend = mediaSendOnStop;
        var recMime = (mediaRecorder && mediaRecorder.mimeType) || mime || "audio/webm";
        mediaChunks = [];
        mediaRecorder = null;
        // CRITICAL: release all mic tracks BEFORE playing Santa's audio (exits iOS/Android call audio mode)
        releaseMediaStream();
        listening = false;
        micBtn.classList.remove("listening");
        if (!shouldSend || !chunks.length) {
          if (state === "listening") setState("idle");
          setStatus(idleStatus());
          return;
        }
        var blob = new Blob(chunks, { type: recMime });
        if (blob.size < 400) {
          if (state === "listening") setState("idle");
          setStatus("Bluey didn't hear anything. Tap the mic and try again.");
          if (handsFree) scheduleRestart(600);
          return;
        }
        var reader = new FileReader();
        reader.onloadend = function () {
          var res = String(reader.result || "");
          var comma = res.indexOf(",");
          var b64 = comma >= 0 ? res.slice(comma + 1) : "";
          var cleanMime = (blob.type || recMime || "audio/webm").split(";")[0];
          if (b64) handleUserAudio(b64, cleanMime, mediaCaptureHandsFree ? "handsfree" : "voice");
          else { setState("idle"); setStatus(idleStatus()); }
        };
        reader.readAsDataURL(blob);
      };

      listening = true;
      micBtn.classList.add("listening");
      setState("listening");
      setStatus("Listening... tap mic to send");
      if (!handsFree) showHeard("");

      // Silence detection via Web Audio AnalyserNode (auto-stop ~1.6s after speech ends)
      try {
        var ctx = ensureAudioCtx();
        if (ctx) {
          var srcNode = ctx.createMediaStreamSource(stream);
          var analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          srcNode.connect(analyser);
          mediaSourceNode = srcNode;
          var buf = new Uint8Array(analyser.fftSize);
          var startedAt = Date.now(), heardSpeech = false, lastSpeechAt = startedAt;
          mediaSilenceTimer = setInterval(function () {
            if (!listening || !mediaRecorder || mediaRecorder.state !== "recording") return;
            analyser.getByteTimeDomainData(buf);
            var sum = 0;
            for (var i = 0; i < buf.length; i++) { var d = (buf[i] - 128) / 128; sum += d * d; }
            var rms = Math.sqrt(sum / buf.length);
            var now = Date.now();
            if (rms > 0.025) { heardSpeech = true; lastSpeechAt = now; }
            if (heardSpeech && (now - startedAt > 1200) && (now - lastSpeechAt > 1600)) {
              stopAudioCapture(true);
            }
          }, 80);
        }
      } catch (e) {}

      mediaMaxTimer = setTimeout(function () {
        if (listening && mediaRecorder && mediaRecorder.state === "recording") stopAudioCapture(true);
      }, 10000);

      mediaRecorder.start(250);
    }).catch(function (err) {
      releaseMediaStream();
      listening = false;
      micBtn.classList.remove("listening");
      setState("idle");
      var name = err && err.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        showReply("Microphone permission wasn't allowed. Please tap Allow when prompted, or enable the microphone in your browser's site settings.", true);
        if (handsFree) { handsFree = false; updateHandsFreeUI(); }
      } else {
        showReply("Couldn't open the microphone (" + (name || "unavailable") + "). You can still type your message to Bluey below!", true);
      }
      setStatus(idleStatus());
    });
  }

  function startRecognition() {
    var SRClass = getSR();
    if (!SRClass) { startAudioCapture(handsFree); return; }
    if (busy || listening) return;
    var finalText = "";
    var lastTranscript = "";
    var fatal = false;
    var fallingBack = false;
    recog = new SRClass();
    recog.lang = recognitionLang();
    recog.interimResults = true;
    recog.continuous = false;
    recog.maxAlternatives = 1;
    var wasHandsFree = handsFree;
    recog.onstart = function () {
      listening = true;
      micBtn.classList.add("listening");
      setState("listening");
      setStatus((handsFree ? "Hands-free ON. " : "") + "Listening... speak now (" + (settings.lang === "auto" ? "Auto: " : "") + langName(recog.lang) + ")");
      if (!handsFree) showHeard("");
    };
    recog.onresult = function (ev) {
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      var combined = (finalText + (finalText && interim ? " " : "") + interim).trim();
      if (combined) lastTranscript = combined;
      showHeard(combined);
    };
    recog.onerror = function (ev) {
      var e = ev && ev.error;
      if (e === "not-allowed" || e === "service-not-allowed" || e === "audio-capture" || e === "network") {
        // NEVER show a false "microphone muted/blocked in Chrome" message: fall back to MediaRecorder + Gemini audio!
        if (hasMediaRecorder()) {
          fallingBack = true;
          preferMediaRecorder = true;
          try { recog.onend = null; recog.abort(); } catch (ex) {}
          listening = false;
          micBtn.classList.remove("listening");
          startAudioCapture(wasHandsFree);
          return;
        }
        fatal = true;
        if (handsFree) { handsFree = false; updateHandsFreeUI(); }
        showReply("Speech recognition isn't available right now. You can type your message to Bluey below!", true);
        setStatus(idleStatus());
      }
      else if (e === "no-speech") {
        if (!handsFree) setStatus("Bluey didn't hear anything. Tap the mic and try again.");
        else if (IS_IOS || IS_IOS_CHROME) { iosNoSpeechCount++; }
      }
      else if (e !== "aborted") { if (!handsFree) setStatus("Sorry, Bluey couldn't hear that (" + e + "). Try again."); }
    };
    recog.onend = function () {
      if (fallingBack) return;
      listening = false;
      micBtn.classList.remove("listening");
      var spoken = (finalText.trim() || lastTranscript.trim());
      if (spoken) { handleUserText(spoken, wasHandsFree ? "handsfree" : "voice"); return; }
      if (state === "listening") setState("idle");
      if (handsFree && !fatal) { setStatus("Hands-free ON. Listening..."); scheduleRestart(400); }
      else if (/Listening/.test(statusEl.textContent)) setStatus(idleStatus());
    };
    try { recog.start(); } catch (e) {
      listening = false;
      if (hasMediaRecorder()) { preferMediaRecorder = true; startAudioCapture(wasHandsFree); }
      else scheduleRestart(800);
    }
  }

  function beginVoiceCapture() {
    if (preferMediaRecorder || IS_IOS_CHROME || !getSR()) startAudioCapture(handsFree);
    else startRecognition();
  }

  function stopRecognition() {
    clearTimeout(restartTimer);
    if (recog) { try { recog.onend = null; recog.abort(); } catch (e) {} }
    stopAudioCapture(false);
    listening = false;
    micBtn.classList.remove("listening");
  }

  function startListening() {
    unlockAudio();
    if (busy) return;
    if (!canListen()) return;
    if (listening) {
      if (mediaRecorder && mediaRecorder.state === "recording") { stopAudioCapture(true); return; }
      try { recog && recog.stop(); } catch (e) {}
      return;
    }
    stopDance();
    stopSpeaking();
    beginVoiceCapture();
  }

  function turnOffHandsFree() {
    handsFree = false;
    updateHandsFreeUI();
    stopRecognition();
  }

  function toggleHandsFree() {
    unlockAudio();
    if (!handsFree) {
      if (!canListen()) return;
      if (!settings.key) {
        showReply("Please paste your free Gemini API key in Settings (tap the gear ⚙️ at the top right) so Bluey can reply.", true);
        setStatus("Tap the gear ⚙️ at the top right to paste your Gemini key");
        return;
      }
      handsFree = true;
      updateHandsFreeUI();
      setStatus("Hands-free ON. Listening...");
      if (!busy && !listening) { stopDance(); stopSpeaking(); beginVoiceCapture(); }
    } else {
      handsFree = false;
      updateHandsFreeUI();
      stopRecognition();
      if (!busy) { setState("idle"); setStatus(idleStatus()); }
    }
  }

  micBtn.addEventListener("click", startListening);
  // v4.3: tapping the yard/Bluey must NEVER open the microphone. Only the red mic button does.
  (function () {
    var fig = document.querySelector(".bluey-figure");
    if (!fig) return;
    fig.setAttribute("title", "Tap Bluey to say hi");
    fig.addEventListener("click", function () {
      unlockAudio();
      if (blueyWrap.classList.contains("act-dance")) return;
      if (state === "listening" || state === "thinking") return;
      playAction(Math.random() < 0.5 ? "wave" : "laugh");
    });
  })();
  hfBtn.addEventListener("click", toggleHandsFree);
  stopBtn.addEventListener("click", function () {
    turnToken++;
    clearTimeout(busyWatchdog); busyWatchdog = null;
    if (handsFree) { handsFree = false; updateHandsFreeUI(); }
    stopRecognition();
    stopDance();
    stopSpeaking();
    busy = false;
  });

  typeForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var t = typeInput.value;
    if (!t.trim()) return;
    typeInput.value = "";
    // A newly typed question always gets an answer, even if Santa is still busy with the last one.
    busy = false;
    stopRecognition();
    stopDance();
    stopSpeaking();
    unlockAudio();
    handleUserText(t, "typed");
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
      settingsMsg = $("settingsMsg"), voiceInfo = $("voiceInfo"),
      onlineVoiceSelect = $("onlineVoiceSelect"), keyBadge = $("keySavedBadge");

  MODELS.forEach(function (m) { var o = document.createElement("option"); o.value = m; o.textContent = m; modelSelect.appendChild(o); });

  function showKeyBadge() {
    if (!keyBadge) return;
    var typed = cleanKey(keyInput.value);
    if (settings.key && typed === settings.key) {
      keyBadge.textContent = storageBlocked ? "✓ Saved (this visit)" : "✓ Saved";
      keyBadge.className = "key-badge ok";
    } else if (typed) {
      keyBadge.textContent = "Not saved yet";
      keyBadge.className = "key-badge warn";
    } else {
      keyBadge.textContent = "No key yet";
      keyBadge.className = "key-badge";
    }
  }

  // Save the key that is typed/pasted in the box right away, so it is never lost
  // if the user taps Test key, the X, or outside the box instead of Save.
  // An empty box never deletes a saved key here (use "Remove key" for that).
  function autoSaveKey() {
    var k = cleanKey(keyInput.value);
    if (k && k !== settings.key) {
      settings.key = k;
      lsSet(LS.key, k);
    }
    showKeyBadge();
    return k;
  }
  var keySaveTimer = null;
  keyInput.addEventListener("input", function () {
    clearTimeout(keySaveTimer);
    showKeyBadge();
    keySaveTimer = setTimeout(autoSaveKey, 400);
  });
  ["change", "blur", "paste"].forEach(function (ev) {
    keyInput.addEventListener(ev, function () { setTimeout(autoSaveKey, ev === "paste" ? 30 : 0); });
  });
  keyInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); autoSaveKey(); keyInput.blur(); saveAllSettings(true); }
  });

  // ---------- v4.4: Sarvam key settings ----------
  var sarvamInput = $("sarvamKeyInput"), sarvamBadge = $("sarvamSavedBadge"),
      sarvamSpeakerSelect = $("sarvamSpeakerSelect"), sarvamMsg = $("sarvamMsg");
  function setSarvamMsg(t, kind) { if (!sarvamMsg) return; sarvamMsg.textContent = t; sarvamMsg.className = "settings-msg" + (kind ? " " + kind : ""); }
  function showSarvamBadge() {
    if (!sarvamBadge) return;
    var typed = cleanSarvamKey(sarvamInput.value);
    if (settings.sarvamKey && typed === settings.sarvamKey) {
      sarvamBadge.textContent = storageBlocked ? "\u2713 Saved (this visit)" : "\u2713 Saved";
      sarvamBadge.className = "key-badge ok";
    } else if (typed) {
      sarvamBadge.textContent = "Not saved yet";
      sarvamBadge.className = "key-badge warn";
    } else {
      sarvamBadge.textContent = settings.sarvamKey ? "\u2713 Saved" : "No Sarvam key";
      sarvamBadge.className = settings.sarvamKey ? "key-badge ok" : "key-badge";
    }
  }
  function autoSaveSarvamKey() {
    var k = cleanSarvamKey(sarvamInput.value);
    if (k && k !== settings.sarvamKey) { settings.sarvamKey = k; lsSet(LS.sarvamKey, k); sarvamBlockedUntil = 0; }
    showSarvamBadge();
    return k || settings.sarvamKey;
  }
  var sarvamSaveTimer = null;
  sarvamInput.addEventListener("input", function () { clearTimeout(sarvamSaveTimer); showSarvamBadge(); sarvamSaveTimer = setTimeout(autoSaveSarvamKey, 400); });
  ["change", "blur", "paste"].forEach(function (ev) {
    sarvamInput.addEventListener(ev, function () { setTimeout(autoSaveSarvamKey, ev === "paste" ? 30 : 0); });
  });
  sarvamInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); autoSaveSarvamKey(); sarvamInput.blur(); } });
  $("toggleSarvamKey").addEventListener("click", function () { sarvamInput.type = sarvamInput.type === "password" ? "text" : "password"; });
  sarvamSpeakerSelect.addEventListener("change", function () {
    var v = sarvamSpeakerSelect.value;
    settings.sarvamSpeaker = SARVAM_SPEAKERS.indexOf(v) === -1 ? "kavitha" : v;
    lsSet(LS.sarvamSpeaker, settings.sarvamSpeaker);
  });
  $("clearSarvamKeyBtn").addEventListener("click", function () {
    clearTimeout(sarvamSaveTimer);
    settings.sarvamKey = ""; sarvamInput.value = ""; lsDel(LS.sarvamKey);
    setSarvamMsg("Sarvam key removed. Bluey uses the Gemini voice again.");
    showSarvamBadge();
  });
  $("testSarvamBtn").addEventListener("click", function () {
    var k = autoSaveSarvamKey();
    if (!k) { setSarvamMsg("Paste your Sarvam AI API key first.", "bad"); return; }
    var sel = settings.lang;
    var tamil = /^ta/i.test(sel || "");
    var greet = tamil ? "\u0BB5\u0BA3\u0B95\u0BCD\u0B95\u0BAE\u0BCD! \u0BA8\u0BBE\u0BA9\u0BCD \u0BAA\u0BC1\u0BB3\u0BC2\u0BAF\u0BBF. \u0B89\u0BA9\u0BCD\u0BA9\u0BCB\u0B9F \u0BB5\u0BBF\u0BB3\u0BC8\u0BAF\u0BBE\u0B9F \u0BB0\u0BCA\u0BAE\u0BCD\u0BAA \u0B9A\u0BA8\u0BCD\u0BA4\u0BCB\u0BB7\u0BAE\u0BBE \u0B87\u0BB0\u0BC1\u0B95\u0BCD\u0B95\u0BC1!"
                      : "Hello! I'm Bluey! I'm so happy to play with you today!";
    var slang = tamil ? "ta-IN" : "en-IN";
    var speaker = sarvamSpeakerSelect.value || settings.sarvamSpeaker;
    setSarvamMsg("Testing Sarvam voice (" + speaker + ", " + (tamil ? "Tamil" : "English") + ")...");
    unlockAudio();
    fetchSarvamTts(greet, slang, speaker, k).then(function (blob) {
      stopSpeaking();
      var token = ++speakToken;
      playBlob(blob, greet, token, function () { setState("talking"); }, function () { setState("idle"); setStatus(idleStatus()); }, function () {
        setSarvamMsg("Sarvam made the voice, but this browser could not play the audio.", "bad");
      });
      setSarvamMsg("\u2713 Sarvam voice works! Bluey is speaking with " + speaker + " (" + (tamil ? "Tamil" : "English") + ").", "ok");
    }, function (err) {
      setSarvamMsg("Sarvam test failed \u2014 " + ((err && err.message) || "unknown error"), "bad");
    });
  });

  function openSettings() {
    keyInput.value = settings.key;
    sarvamInput.value = settings.sarvamKey;
    sarvamSpeakerSelect.value = settings.sarvamSpeaker;
    setSarvamMsg("");
    showSarvamBadge();
    modelSelect.value = settings.model;
    voiceToggle.checked = settings.voiceOn;
    onlineVoiceSelect.value = settings.onlineVoice;
    pitchRange.value = settings.pitch;
    pitchVal.textContent = settings.pitch.toFixed(2);
    settingsMsg.textContent = "";
    showKeyBadge();
    loadVoices();
    voiceInfo.textContent = voiceStatusText(settings.lang);
    modal.classList.remove("hidden");
    try { modal.querySelector(".modal-card").scrollTop = 0; } catch (e) {}
  }
  function closeSettings() {
    if (modal.classList.contains("hidden")) return;
    autoSaveKey();
    autoSaveSarvamKey();
    modal.classList.add("hidden");
    // first visit: let the "Who's talking to Santa?" question have its turn now
    try { document.dispatchEvent(new CustomEvent("bluey:settingsclosed")); } catch (e) {}
  }
  $("settingsBtn").addEventListener("click", openSettings);
  $("closeSettings").addEventListener("click", closeSettings);
  modal.addEventListener("click", function (e) { if (e.target === modal) closeSettings(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSettings(); });
  $("toggleKey").addEventListener("click", function () { keyInput.type = keyInput.type === "password" ? "text" : "password"; });
  pitchRange.addEventListener("input", function () { pitchVal.textContent = parseFloat(pitchRange.value).toFixed(2); });

  function saveAllSettings(keepOpen) {
    autoSaveKey();
    autoSaveSarvamKey();
    settings.model = modelSelect.value;
    settings.voiceOn = voiceToggle.checked;
    settings.onlineVoice = onlineVoiceSelect.value || "gemini";
    lsSet(LS.online, settings.onlineVoice);
    settings.pitch = parseFloat(pitchRange.value) || 0.6;
    lsSet(LS.model, settings.model);
    lsSet(LS.voice, settings.voiceOn ? "1" : "0");
    lsSet(LS.pitch, String(settings.pitch));
    var where = storageBlocked ? " for this visit (this browser is blocking saved storage)" : "";
    settingsMsg.textContent = settings.key ? "✓ Key saved" + where + ". Hooray!" : "Saved, but no key is set yet.";
    if (settings.sarvamKey) settingsMsg.textContent += " Sarvam voice is on.";
    showKeyBadge();
    if (settings.key && !keepOpen) setTimeout(closeSettings, 700);
  }
  $("saveSettingsBtn").addEventListener("click", function () { saveAllSettings(false); });
  $("clearKeyBtn").addEventListener("click", function () {
    clearTimeout(keySaveTimer);
    settings.key = ""; keyInput.value = ""; lsDel(LS.key); lsDel(OLD_LS.key);
    settingsMsg.textContent = "Key removed from this browser.";
    showKeyBadge();
  });
  $("testKeyBtn").addEventListener("click", function () {
    var k = autoSaveKey();
    if (!k) { settingsMsg.textContent = "Paste a key first."; return; }
    settingsMsg.textContent = "Testing... (key saved)";
    var savedModel = settings.model; settings.model = modelSelect.value;
    callGemini("Hello Bluey!", k).then(function (out) {
      settingsMsg.textContent = "✓ Key saved. Success! Model " + out.model + " replied: " + out.reply;
    }).catch(function (err) {
      settingsMsg.textContent = "Key saved, but the test failed: " + friendlyError(err);
    }).then(function () { settings.model = savedModel; showKeyBadge(); });
  });

  // ---------- start ----------
  setState("idle");
  setStatus(idleStatus());
  if (location.protocol === "file:") showReply("Please open Talking Bluey over http:// or https:// so the microphone can work (http://localhost).", true);
  else if (!settings.key) {
    setTimeout(function () { if (!settings.key) openSettings(); }, 800);
  }

  // ================= v3.5: Dance button + Dance Picker (5 Christmas dances, real Santa) =================
  var danceBtn = $("danceBtn"), danceBtnTimer = null;
  var dancePicker = $("dancePicker"), danceStopBtn = $("danceStopBtn");
  var DANCE_CLASSES = ["dance-dancemode", "dance-keepyuppy", "dance-grannies", "dance-freeze", "dance-sleepytime"];
  function setDanceBtn(on) {
    if (!danceBtn) return;
    danceBtn.classList.toggle("on", on);
    danceBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  function currentDanceStyle() {
    for (var i = 0; i < DANCE_CLASSES.length; i++) if (blueyWrap.classList.contains(DANCE_CLASSES[i])) return DANCE_CLASSES[i].slice(6);
    return null;
  }
  function highlightDancePill(style) {
    if (!dancePicker) return;
    var pills = dancePicker.querySelectorAll(".dance-pill");
    for (var i = 0; i < pills.length; i++) {
      var on = !!style && pills[i].getAttribute("data-dance") === style;
      pills[i].classList.toggle("active", on);
      pills[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    if (danceStopBtn) danceStopBtn.classList.toggle("hidden", !style);
  }
  function setPickerOpen(open) {
    if (!dancePicker) return;
    dancePicker.classList.toggle("hidden", !open);
    if (danceBtn) danceBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  var DANCE_NAMES = { dancemode: "Dance Mode", keepyuppy: "Keepy Uppy Beat", grannies: "Grannies Groove", freeze: "Freeze Dance", sleepytime: "Sleepytime" };
  var danceNow = $("danceNow"), danceNowText = $("danceNowText"), danceNowStop = $("danceNowStop");
  function showDanceNow(style) {
    if (!danceNow) return;
    if (style) {
      if (danceNowText) danceNowText.textContent = "💃 Dancing: " + (DANCE_NAMES[style] || "Dance Mode");
      danceNow.classList.remove("hidden");
    } else {
      danceNow.classList.add("hidden");
    }
  }
  function stopDance() {
    clearTimeout(danceBtnTimer); danceBtnTimer = null;
    stopDanceMusic();
    if (blueyWrap.classList.contains("act-dance")) clearAction();
    setDanceBtn(false);
    highlightDancePill(null);
    showDanceNow(null);
  }
  function startDance(style) {
    style = DANCE_TUNES[style] ? style : "dancemode";
    stopRecognition();
    stopSpeaking();
    stopDance();
    playAction("dance", { soft: false, style: style });
    setDanceBtn(true);
    highlightDancePill(style);
    setPickerOpen(false);      // collapse the picker so Bluey dances unobstructed
    showDanceNow(style);
    danceBtnTimer = setTimeout(function () { danceBtnTimer = null; setDanceBtn(false); highlightDancePill(null); }, ACTION_MS.dance + 600);
  }
  if (danceBtn) danceBtn.addEventListener("click", function () {
    unlockAudio();
    var open = dancePicker && dancePicker.classList.contains("hidden");
    setPickerOpen(!!open);
    if (!open) return;
    highlightDancePill(currentDanceStyle());
  });
  if (dancePicker) dancePicker.addEventListener("click", function (e) {
    var pill = e.target && e.target.closest ? e.target.closest(".dance-pill") : null;
    if (!pill) return;
    unlockAudio();
    var style = pill.getAttribute("data-dance");
    if (currentDanceStyle() === style && blueyWrap.classList.contains("act-dance")) { stopDance(); return; }
    startDance(style);   // starts, or switches smoothly to the new dance & tune
  });
  if (danceStopBtn) danceStopBtn.addEventListener("click", function () { stopDance(); setPickerOpen(false); });
  if (danceNowStop) danceNowStop.addEventListener("click", function () { stopDance(); setPickerOpen(false); });
  document.addEventListener("bluey:danceend", function () { clearTimeout(danceBtnTimer); danceBtnTimer = null; setDanceBtn(false); highlightDancePill(null); showDanceNow(null); });
  document.addEventListener("bluey:stop", function () { clearTimeout(danceBtnTimer); danceBtnTimer = null; setDanceBtn(false); highlightDancePill(null); showDanceNow(null); });

  // ================= v4.0: Game button - Keepy Uppy! Balloon Game =================
  (function initKeepyUppy() {
    var ov = $("gameOverlay"), gc = $("gameCanvas");
    if (!ov || !gc) return;
    var gg = gc.getContext("2d");
    var G = { running: false, score: 0, time: 40, lives: 3, blueyX: 300, items: [], last: 0, spawn: 0, raf: 0, cloudT: 0 };
    var BALLOON_COLORS = ["#FF5E5B", "#2D8CFF", "#FFD166", "#FF7EB6", "#6CC24A"];
    var KINDS = [
      { type: "balloon", pts: 10, r: 28, bad: false },
      { type: "balloon", pts: 10, r: 26, bad: false },
      { type: "star",    pts: 25, r: 30, bad: false },
      { type: "pinecone", pts: 0, r: 22, bad: true },
      { type: "mud",      pts: 0, r: 24, bad: true }
    ];
    function rnd(a, b) { return a + Math.random() * (b - a); }
    function pickKind() {
      var r = Math.random();
      if (r < 0.56) return KINDS[0];
      if (r < 0.72) return KINDS[2];
      if (r < 0.86) return KINDS[3];
      return KINDS[4];
    }
    function gameHud() {
      $("gameScore").textContent = String(G.score);
      $("gameTime").textContent = String(Math.max(0, Math.ceil(G.time)));
      $("gameLives").textContent = "❤️".repeat(Math.max(0, G.lives)) || "💔";
    }
    function openGame() {
      stopDance();
      stopSpeaking();
      turnOffHandsFree();
      ov.classList.remove("hidden");
      showKeepyIntro();
      $("gameStart").classList.remove("hidden");
    }
    function showKeepyIntro() {
      $("gamePanelTitle").textContent = "🎈 Keepy Uppy!";
      $("gamePanelText").textContent = "Move Bluey with your finger, mouse, or arrow keys. Bounce colorful balloons (+10 pts, golden star balloon +25 pts!) and dodge prickly pinecones and mud splats!";
      $("gameStartBtn").textContent = "▶ Start";
      G.running = false; G.score = 0; G.time = 40; G.lives = 3; G.items = []; G.blueyX = 300;
      gameHud(); drawGame();
    }
    function closeGame() {
      if (ov.classList.contains("hidden")) return;
      G.running = false; cancelAnimationFrame(G.raf);
      ov.classList.add("hidden");
      // Prevent touch-release click-through to Bluey underneath
      var until = Date.now() + 400;
      document.addEventListener("click", function guard(ev) {
        if (Date.now() < until) { ev.stopPropagation(); ev.preventDefault(); }
      }, { capture: true, once: true });
    }
    function startGame() {
      unlockAudio();
      $("gameStart").classList.add("hidden");
      G.running = true; G.score = 0; G.time = 40; G.lives = 3; G.items = []; G.blueyX = 300;
      G.last = performance.now(); G.spawn = 0.25;
      gameHud();
      G.raf = requestAnimationFrame(gameLoop);
    }
    function endGame(reason) {
      G.running = false; cancelAnimationFrame(G.raf);
      var s = G.score;
      var msg = s >= 200 ? "Wackadoo! Keepy Uppy Champion" : s >= 100 ? "Hooray! Awesome balloon bouncing" : "For real life, great try";
      $("gamePanelTitle").textContent = reason === "lives" ? "🎈 Pop! Game Over!" : "🎉 Time's Up!";
      $("gamePanelText").textContent = "Your score: " + s + " points. " + msg + "! 🐾";
      $("gameStartBtn").textContent = "↻ Play again";
      $("gameStart").classList.remove("hidden");
      showReply(msg + "! You scored " + s + " points in Keepy Uppy! Hooray!", false);
    }
    function gameLoop(t) {
      if (!G.running) return;
      var dt = Math.min(0.05, (t - G.last) / 1000); G.last = t;
      G.time -= dt; G.spawn -= dt; G.cloudT += dt;
      if (G.time <= 0) { G.time = 0; gameHud(); endGame("time"); return; }
      if (G.spawn <= 0) {
        var k = pickKind();
        G.items.push({
          type: k.type, pts: k.pts, r: k.r, bad: k.bad,
          col: BALLOON_COLORS[Math.floor(Math.random() * BALLOON_COLORS.length)],
          x: rnd(48, 552), y: -36,
          vy: rnd(165, 290) + (40 - G.time) * 2.8,
          sway: rnd(0, Math.PI * 2)
        });
        G.spawn = Math.max(0.32, 0.78 - (40 - G.time) * 0.009);
      }
      var by = 710;
      for (var i = G.items.length - 1; i >= 0; i--) {
        var it = G.items[i];
        it.y += it.vy * dt;
        it.sway += dt * 3;
        if (!it.bad) it.x += Math.sin(it.sway) * 28 * dt;
        if (it.x < 34) it.x = 34;
        if (it.x > 566) it.x = 566;
        if (it.y > by - 36 && it.y < by + 44 && Math.abs(it.x - G.blueyX) < 68) {
          G.items.splice(i, 1);
          if (it.bad) {
            G.lives -= 1;
            if (G.lives <= 0) { gameHud(); drawGame(); endGame("lives"); return; }
          } else {
            G.score += it.pts;
          }
          gameHud(); continue;
        }
        if (it.y > 840) G.items.splice(i, 1);
      }
      gameHud(); drawGame();
      G.raf = requestAnimationFrame(gameLoop);
    }
    function drawCloud(x, y, s) {
      gg.save(); gg.translate(x, y); gg.scale(s, s);
      gg.fillStyle = "rgba(255,255,255,0.85)";
      gg.beginPath();
      gg.arc(0, 0, 24, 0, Math.PI * 2);
      gg.arc(24, -8, 30, 0, Math.PI * 2);
      gg.arc(52, 0, 24, 0, Math.PI * 2);
      gg.fill(); gg.restore();
    }
    function drawBlueyPaddle(cx, cy) {
      gg.save(); gg.translate(cx, cy);
      // Left & right raised paws
      gg.fillStyle = "#88CCF8";
      gg.strokeStyle = "#16325C"; gg.lineWidth = 3;
      gg.beginPath(); gg.roundRect(-62, -4, 24, 16, 8); gg.fill(); gg.stroke();
      gg.beginPath(); gg.roundRect(38, -4, 24, 16, 8); gg.fill(); gg.stroke();
      // Pointed ears (dark navy outside, tan inside)
      gg.fillStyle = "#2E3A59";
      gg.beginPath(); gg.moveTo(-36, -24); gg.lineTo(-28, -56); gg.lineTo(-10, -24); gg.closePath(); gg.fill(); gg.stroke();
      gg.beginPath(); gg.moveTo(36, -24); gg.lineTo(28, -56); gg.lineTo(10, -24); gg.closePath(); gg.fill(); gg.stroke();
      gg.fillStyle = "#F5D08A";
      gg.beginPath(); gg.moveTo(-31, -26); gg.lineTo(-27, -45); gg.lineTo(-16, -26); gg.closePath(); gg.fill();
      gg.beginPath(); gg.moveTo(31, -26); gg.lineTo(27, -45); gg.lineTo(16, -26); gg.closePath(); gg.fill();
      // Bluey rectangular rounded head
      gg.fillStyle = "#7EC8F8";
      gg.beginPath(); gg.roundRect(-42, -28, 84, 62, 16); gg.fill(); gg.stroke();
      // Dark navy eye patches
      gg.fillStyle = "#2E3A59";
      gg.beginPath(); gg.roundRect(-41, -24, 30, 32, 8); gg.fill();
      gg.beginPath(); gg.roundRect(11, -24, 30, 32, 8); gg.fill();
      // Light blue oval eyebrows
      gg.fillStyle = "#C7EAFF";
      gg.beginPath(); gg.ellipse(-24, -27, 13, 6, -0.15, 0, Math.PI * 2); gg.fill(); gg.stroke();
      gg.beginPath(); gg.ellipse(24, -27, 13, 6, 0.15, 0, Math.PI * 2); gg.fill(); gg.stroke();
      // Big expressive oval eyes
      gg.fillStyle = "#fff";
      gg.beginPath(); gg.ellipse(-16, -8, 12, 14, 0, 0, Math.PI * 2); gg.fill(); gg.stroke();
      gg.beginPath(); gg.ellipse(16, -8, 12, 14, 0, 0, Math.PI * 2); gg.fill(); gg.stroke();
      gg.fillStyle = "#111";
      gg.beginPath(); gg.ellipse(-14, -8, 4.5, 6.5, 0, 0, Math.PI * 2); gg.fill();
      gg.beginPath(); gg.ellipse(14, -8, 4.5, 6.5, 0, 0, Math.PI * 2); gg.fill();
      // Tan muzzle & dark navy nose & happy smile
      gg.fillStyle = "#F5D08A";
      gg.beginPath(); gg.roundRect(-18, -2, 36, 26, 12); gg.fill(); gg.stroke();
      gg.fillStyle = "#2E3A59";
      gg.beginPath(); gg.ellipse(0, 2, 10, 7, 0, 0, Math.PI * 2); gg.fill();
      gg.strokeStyle = "#16325C"; gg.lineWidth = 2.5;
      gg.beginPath(); gg.arc(0, 11, 9, 0.15 * Math.PI, 0.85 * Math.PI); gg.stroke();
      gg.restore();
    }
    function drawGame() {
      // Sunny Brisbane backyard sky
      var g = gg.createLinearGradient(0, 0, 0, 800);
      g.addColorStop(0, "#38B6FF"); g.addColorStop(0.68, "#AEE6FF"); g.addColorStop(0.84, "#9EE061"); g.addColorStop(1, "#6CC24A");
      gg.fillStyle = g; gg.fillRect(0, 0, 600, 800);
      // Drifting clouds
      drawCloud(((G.cloudT * 18 + 60) % 720) - 80, 95, 0.9);
      drawCloud(((G.cloudT * 12 + 340) % 720) - 80, 165, 0.72);
      // Grassy backyard hill
      gg.fillStyle = "#88D653";
      gg.beginPath(); gg.ellipse(300, 780, 380, 95, 0, 0, Math.PI * 2); gg.fill();
      // Little white daisies on the grass
      gg.fillStyle = "#fff";
      for (var d = 0; d < 7; d++) {
        var dx = 45 + d * 86, dy = 748 + (d % 2) * 18;
        gg.beginPath(); gg.arc(dx, dy, 4, 0, Math.PI * 2); gg.fill();
        gg.fillStyle = "#FFD166"; gg.beginPath(); gg.arc(dx, dy, 2, 0, Math.PI * 2); gg.fill();
        gg.fillStyle = "#fff";
      }
      // Falling balloons & hazards
      for (var i = 0; i < G.items.length; i++) {
        var it = G.items[i];
        if (it.type === "balloon" || it.type === "star") {
          var col = it.type === "star" ? "#FFD166" : it.col;
          gg.strokeStyle = "rgba(255,255,255,0.85)"; gg.lineWidth = 2;
          gg.beginPath(); gg.moveTo(it.x, it.y + it.r); gg.quadraticCurveTo(it.x + 8, it.y + it.r + 18, it.x - 4, it.y + it.r + 34); gg.stroke();
          gg.fillStyle = col; gg.strokeStyle = "#16325C"; gg.lineWidth = 2.5;
          gg.beginPath(); gg.ellipse(it.x, it.y, it.r * 0.86, it.r, 0, 0, Math.PI * 2); gg.fill(); gg.stroke();
          gg.fillStyle = "rgba(255,255,255,0.45)";
          gg.beginPath(); gg.ellipse(it.x - it.r * 0.28, it.y - it.r * 0.3, it.r * 0.2, it.r * 0.32, -0.35, 0, Math.PI * 2); gg.fill();
          if (it.type === "star") {
            gg.fillStyle = "#fff"; gg.font = "bold 22px sans-serif"; gg.textAlign = "center"; gg.textBaseline = "middle";
            gg.fillText("★", it.x, it.y + 1);
          }
        } else if (it.type === "pinecone") {
          gg.fillStyle = "#7B4B2A"; gg.strokeStyle = "#3E2312"; gg.lineWidth = 2.5;
          gg.beginPath(); gg.ellipse(it.x, it.y, 18, 22, 0, 0, Math.PI * 2); gg.fill(); gg.stroke();
          gg.strokeStyle = "#C58958"; gg.lineWidth = 2;
          gg.beginPath(); gg.moveTo(it.x - 10, it.y - 6); gg.lineTo(it.x + 10, it.y + 6); gg.moveTo(it.x + 10, it.y - 6); gg.lineTo(it.x - 10, it.y + 6); gg.stroke();
        } else {
          // mud splat
          gg.fillStyle = "#6B4423"; gg.strokeStyle = "#3D2511"; gg.lineWidth = 2;
          gg.beginPath();
          gg.arc(it.x, it.y, 16, 0, Math.PI * 2);
          gg.arc(it.x - 14, it.y + 6, 8, 0, Math.PI * 2);
          gg.arc(it.x + 15, it.y - 4, 7, 0, Math.PI * 2);
          gg.arc(it.x + 6, it.y + 13, 7, 0, Math.PI * 2);
          gg.fill(); gg.stroke();
        }
      }
      drawBlueyPaddle(G.blueyX, 710);
    }
    function pointerToGame(e) {
      var r = gc.getBoundingClientRect();
      G.blueyX = Math.max(54, Math.min(546, (e.clientX - r.left) * 600 / r.width));
    }
    var dragging = false;
    gc.addEventListener("pointerdown", function (e) { dragging = true; try { gc.setPointerCapture(e.pointerId); } catch (er) {} pointerToGame(e); });
    gc.addEventListener("pointermove", function (e) { if (dragging || e.pointerType === "mouse") pointerToGame(e); });
    gc.addEventListener("pointerup", function () { dragging = false; });
    gc.addEventListener("pointercancel", function () { dragging = false; });
    document.addEventListener("keydown", function (e) {
      if (!G.running) return;
      if (e.key === "ArrowLeft") G.blueyX = Math.max(54, G.blueyX - 42);
      if (e.key === "ArrowRight") G.blueyX = Math.min(546, G.blueyX + 42);
    });
    $("gameStartBtn").addEventListener("click", startGame);
    $("gameCloseBtn").addEventListener("click", closeGame);
    $("gameCloseBtn").addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") closeGame(); });
    gc.addEventListener("lostpointercapture", function () { dragging = false; });
    window.BlueyGameTest = { showIntro: showKeepyIntro, halt: function () { G.running = false; cancelAnimationFrame(G.raf); }, state: function () { return { running: G.running, score: G.score, time: G.time, lives: G.lives, x: G.blueyX, items: G.items.length }; } };
  })();


  // ================= v4.3: Games picker + 6 games =================
  (function initGamesHub() {
    var ov = $("gameOverlay");
    if (!ov) return;
    var picker = $("gamesPicker"), backBtn = $("gameBackBtn"), titleEl = $("miniGameTitle");
    var keepyCanvas = $("gameCanvas"), keepyStart = $("gameStart");
    var views = { quiz: $("quizGame"), pattern: $("patternGame"), xylo: $("xyloGame"), memory: $("memoryGame") };
    var current = "picker";
    var TITLES = { picker: "🎮 Games", keepy: "🎈 Keepy Uppy", memory: "🃏 Memory Match", odd: "🔎 Odd One Out", color: "🎨 Color & Shape Match", pattern: "✨ Pattern Follow", xylo: "🎵 Magic Xylophone" };

    function tone(freq, dur, type, gain, delay) {
      try {
        var ctx = ensureAudioCtx(); if (!ctx) return;
        var t0 = ctx.currentTime + (delay || 0);
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type || "sine"; o.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(gain || 0.25, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + (dur || 0.4));
        o.connect(g); g.connect(ctx.destination);
        o.start(t0); o.stop(t0 + (dur || 0.4) + 0.05);
      } catch (e) {}
    }
    function cheer() { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, 0.35, "triangle", 0.22, i * 0.11); }); }
    function oops() { tone(220, 0.25, "sine", 0.15); }
    function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

    function setHud(mode) {
      var keepy = mode === "keepy";
      var khs = ov.querySelectorAll(".kh-keepy");
      for (var i = 0; i < khs.length; i++) khs[i].classList.toggle("hidden", !keepy);
      if (titleEl) { titleEl.classList.toggle("hidden", keepy); titleEl.textContent = TITLES[mode] || "🎮 Games"; }
      if (backBtn) backBtn.classList.toggle("hidden", mode === "picker");
    }
    function hideAll() {
      stopKeepy();
      stopXylo();
      stopPattern();
      if (picker) picker.classList.add("hidden");
      keepyCanvas.classList.add("hidden");
      keepyStart.classList.add("hidden");
      Object.keys(views).forEach(function (k) { if (views[k]) views[k].classList.add("hidden"); });
    }
    function stopKeepy() {
      // stop the Keepy Uppy loop without closing the overlay
      try {
        var st = window.BlueyGameTest && window.BlueyGameTest.state();
        if (st && st.running) window.BlueyGameTest.halt();
      } catch (e) {}
    }
    function showPicker() {
      hideAll();
      current = "picker";
      if (picker) picker.classList.remove("hidden");
      setHud("picker");
    }
    function openHub() {
      stopDance(); stopSpeaking(); turnOffHandsFree();
      ov.classList.remove("hidden");
      showPicker();
    }
    function guardClicks() {
      var until = Date.now() + 400;
      document.addEventListener("click", function guard(ev) {
        if (Date.now() < until) { ev.stopPropagation(); ev.preventDefault(); }
      }, { capture: true, once: true });
    }
    function closeHub() {
      if (ov.classList.contains("hidden")) return;
      hideAll();
      ov.classList.add("hidden");
      guardClicks();
    }

    function launch(game) {
      unlockAudio();
      hideAll();
      current = game;
      setHud(game);
      if (game === "keepy") {
        keepyCanvas.classList.remove("hidden");
        window.BlueyGameTest.showIntro();
        keepyStart.classList.remove("hidden");
      } else if (game === "memory") { views.memory.classList.remove("hidden"); startMemory(); }
      else if (game === "odd" || game === "color") { views.quiz.classList.remove("hidden"); startQuiz(game); }
      else if (game === "pattern") { views.pattern.classList.remove("hidden"); startPattern(); }
      else if (game === "xylo") { views.xylo.classList.remove("hidden"); startXylo(); }
    }

    if (picker) picker.addEventListener("click", function (e) {
      var card = e.target && e.target.closest ? e.target.closest(".gp-card") : null;
      if (card) launch(card.getAttribute("data-game"));
    });
    if (backBtn) {
      backBtn.addEventListener("click", function () { showPicker(); });
      backBtn.addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") { e.preventDefault(); showPicker(); } });
    }
    var closeBtn = $("gameCloseBtn");
    if (closeBtn) {
      closeBtn.addEventListener("click", function (e) { e.stopPropagation(); closeHub(); });
      closeBtn.addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") { e.preventDefault(); closeHub(); } });
    }

    // ---------- Memory Match ----------
    var MEM_ICONS = ["🎈", "🐾", "⭐", "🌈", "🎵", "🦋"];
    var mem = { first: null, lock: false, matched: 0, moves: 0 };
    function startMemory() {
      var grid = $("memGrid"); if (!grid) return;
      grid.innerHTML = "";
      mem.first = null; mem.lock = false; mem.matched = 0;
      $("memMsg").textContent = "Find the matching pairs!";
      var icons = shuffle(MEM_ICONS).slice(0, 4);
      shuffle(icons.concat(icons)).forEach(function (ic) {
        var b = document.createElement("button");
        b.className = "mem-card"; b.setAttribute("data-icon", ic); b.setAttribute("aria-label", "Card");
        b.innerHTML = '<span class="mem-inner"><span class="mem-face mem-back">🐾</span><span class="mem-face mem-front">' + ic + '</span></span>';
        b.addEventListener("click", function () { flipCard(b); });
        grid.appendChild(b);
      });
    }
    function flipCard(b) {
      if (mem.lock || b.classList.contains("flipped") || b.classList.contains("matched")) return;
      unlockAudio();
      b.classList.add("flipped");
      tone(660, 0.15, "sine", 0.18);
      if (!mem.first) { mem.first = b; return; }
      var a = mem.first; mem.first = null;
      if (a.getAttribute("data-icon") === b.getAttribute("data-icon")) {
        a.classList.add("matched"); b.classList.add("matched");
        mem.matched++;
        setTimeout(function () { tone(784, 0.2, "triangle", 0.22); tone(1047, 0.3, "triangle", 0.22, 0.12); }, 250);
        if (mem.matched === 4) {
          $("memMsg").textContent = "🎉 Hooray! You found all the pairs!";
          setTimeout(cheer, 500);
          showReply("Hooray! You matched all the pairs in Memory Match! 🐾", false);
        } else $("memMsg").textContent = "Yay! A match! Keep going!";
      } else {
        mem.lock = true;
        setTimeout(function () {
          a.classList.remove("flipped"); b.classList.remove("flipped");
          mem.lock = false;
          $("memMsg").textContent = "Try again! Find the matching pairs!";
        }, 900);
      }
    }
    if ($("memAgainBtn")) $("memAgainBtn").addEventListener("click", startMemory);

    // ---------- Odd One Out + Color & Shape Match ----------
    var ODD_SETS = [
      ["🎈", "⭐"], ["🐶", "🐱"], ["🍎", "🍌"], ["🌸", "🌻"], ["🚗", "🚌"], ["⚽", "🏀"], ["🦋", "🐝"], ["🍓", "🍇"]
    ];
    var COLOR_ITEMS = [
      { icon: "🎈", color: "#E53935", name: "Red Balloon" },
      { icon: "⭐", color: "#F9A825", name: "Yellow Star" },
      { icon: "🐾", color: "#1E88E5", name: "Blue Paw" },
      { icon: "🍃", color: "#43A047", name: "Green Leaf" },
      { icon: "💜", color: "#8E24AA", name: "Purple Heart" },
      { icon: "🧡", color: "#FB8C00", name: "Orange Heart" }
    ];
    var quiz = { mode: "odd", round: 0, score: 0, answer: null, lock: false };
    function startQuiz(mode) {
      quiz.mode = mode; quiz.round = 0; quiz.score = 0;
      nextQuizRound();
    }
    function quizStars() { $("quizStars").textContent = "⭐".repeat(quiz.score); }
    function nextQuizRound() {
      quiz.lock = false;
      if (quiz.round >= 5) {
        $("quizMsg").textContent = "🎉 All done! You got " + quiz.score + " of 5!";
        $("quizGrid").innerHTML = "";
        $("quizTarget").classList.add("hidden");
        var again = document.createElement("button");
        again.className = "btn primary big"; again.textContent = "↻ Play again";
        again.style.gridColumn = "1 / span 2"; again.style.alignSelf = "center"; again.style.justifySelf = "center";
        again.addEventListener("click", function () { startQuiz(quiz.mode); });
        $("quizGrid").appendChild(again);
        cheer();
        showReply("Hooray! You got " + quiz.score + " of 5 in " + (quiz.mode === "odd" ? "Odd One Out" : "Color & Shape Match") + "! 🐾", false);
        return;
      }
      quiz.round++;
      $("quizMsg").textContent = "Round " + quiz.round + " of 5";
      quizStars();
      var grid = $("quizGrid"); grid.innerHTML = "";
      var tiles = [];
      if (quiz.mode === "odd") {
        $("quizTarget").classList.add("hidden");
        var set = ODD_SETS[Math.floor(Math.random() * ODD_SETS.length)];
        var oddIdx = Math.floor(Math.random() * 4);
        for (var i = 0; i < 4; i++) tiles.push({ icon: i === oddIdx ? set[1] : set[0], correct: i === oddIdx });
      } else {
        var picks = shuffle(COLOR_ITEMS).slice(0, 4);
        var target = picks[Math.floor(Math.random() * 4)];
        $("quizTarget").classList.remove("hidden");
        $("quizTarget").innerHTML = '<span class="qt-icon">' + target.icon + '</span><span class="qt-label">Find the ' + target.name + '!</span>';
        tiles = picks.map(function (p) { return { icon: p.icon, label: p.name, correct: p === target }; });
      }
      tiles.forEach(function (t) {
        var b = document.createElement("button");
        b.className = "quiz-tile";
        b.innerHTML = t.icon + (t.label ? '<span class="qz-label">' + t.label + '</span>' : "");
        b.setAttribute("aria-label", t.label || "tile");
        b.addEventListener("click", function () { answerQuiz(b, t.correct); });
        grid.appendChild(b);
      });
    }
    function answerQuiz(b, correct) {
      if (quiz.lock) return;
      unlockAudio();
      if (correct) {
        quiz.lock = true; quiz.score++;
        b.classList.add("good");
        tone(880, 0.18, "triangle", 0.22); tone(1175, 0.25, "triangle", 0.2, 0.1);
        $("quizMsg").textContent = "🎉 Yes! Great job!";
        quizStars();
        setTimeout(nextQuizRound, 900);
      } else {
        b.classList.add("bad"); oops();
        $("quizMsg").textContent = "Almost! Try again 😊";
        setTimeout(function () { b.classList.remove("bad"); }, 450);
      }
    }

    // ---------- Pattern Follow (kid Simon) ----------
    var PADS = [
      { icon: "🎈", color: "#FF5E5B", freq: 392 },
      { icon: "⭐", color: "#FFD166", freq: 494 },
      { icon: "🐾", color: "#2D8CFF", freq: 587 },
      { icon: "🍃", color: "#6CC24A", freq: 659 }
    ];
    var pat = { seq: [], pos: 0, level: 0, accepting: false, timers: [], best: 0 };
    function stopPattern() { pat.timers.forEach(clearTimeout); pat.timers = []; pat.accepting = false; }
    function buildPads() {
      var g = $("patternGrid"); if (!g || g.childNodes.length) return;
      PADS.forEach(function (p, i) {
        var b = document.createElement("button");
        b.className = "pattern-pad"; b.style.background = p.color; b.textContent = p.icon;
        b.setAttribute("data-pad", String(i)); b.setAttribute("aria-label", "Pad " + (i + 1));
        b.addEventListener("click", function () { tapPad(i); });
        g.appendChild(b);
      });
    }
    function lightPad(i, ms) {
      var b = $("patternGrid").querySelector('[data-pad="' + i + '"]');
      if (!b) return;
      b.classList.add("lit"); tone(PADS[i].freq, Math.min(0.5, ms / 1000), "triangle", 0.25);
      pat.timers.push(setTimeout(function () { b.classList.remove("lit"); }, ms * 0.7));
    }
    function startPattern() {
      buildPads(); stopPattern();
      pat.seq = []; pat.level = 0;
      nextPatternLevel();
    }
    function nextPatternLevel() {
      pat.level++;
      pat.seq.push(Math.floor(Math.random() * 4));
      pat.pos = 0; pat.accepting = false;
      $("patternLevel").textContent = "Level " + pat.level;
      $("patternMsg").textContent = "👀 Watch the lights!";
      pat.seq.forEach(function (p, i) {
        pat.timers.push(setTimeout(function () { lightPad(p, 600); }, 800 + i * 850));
      });
      pat.timers.push(setTimeout(function () { pat.accepting = true; $("patternMsg").textContent = "👉 Your turn! Tap them back!"; }, 800 + pat.seq.length * 850));
    }
    function tapPad(i) {
      if (!pat.accepting) return;
      unlockAudio();
      lightPad(i, 350);
      if (pat.seq[pat.pos] === i) {
        pat.pos++;
        if (pat.pos >= pat.seq.length) {
          pat.accepting = false;
          if (pat.level >= 6) {
            $("patternMsg").textContent = "🎉 Amazing! You finished level " + pat.level + "!";
            cheer();
            showReply("Wackadoo! You copied the pattern all the way to level " + pat.level + "! 🐾", false);
            pat.timers.push(setTimeout(startPattern, 3500));
          } else {
            $("patternMsg").textContent = "🎉 Great memory!";
            tone(1047, 0.3, "triangle", 0.2, 0.2);
            pat.timers.push(setTimeout(nextPatternLevel, 1200));
          }
        }
      } else {
        pat.accepting = false; oops();
        $("patternMsg").textContent = "Good try! Watch again 😊";
        pat.seq.pop(); pat.level--;
        pat.timers.push(setTimeout(nextPatternLevel, 1400));
      }
    }

    // ---------- Magic Xylophone ----------
    var XYLO = [
      { n: "C", f: 523.25, c: "#E53935" }, { n: "D", f: 587.33, c: "#FB8C00" }, { n: "E", f: 659.25, c: "#FDD835" }, { n: "F", f: 698.46, c: "#43A047" },
      { n: "G", f: 783.99, c: "#00ACC1" }, { n: "A", f: 880.00, c: "#1E88E5" }, { n: "B", f: 987.77, c: "#5E35B1" }, { n: "C", f: 1046.5, c: "#D81B60" }
    ];
    var xy = { mode: "free", target: -1, hits: 0, timers: [], frozen: false };
    function stopXylo() { xy.timers.forEach(clearTimeout); xy.timers = []; xy.mode = "free"; }
    function xyloNote(i) {
      try {
        var ctx = ensureAudioCtx(); if (!ctx) return;
        var t0 = ctx.currentTime;
        [1, 3.9].forEach(function (mult, k) {
          var o = ctx.createOscillator(), g = ctx.createGain();
          o.type = "sine"; o.frequency.value = XYLO[i].f * mult;
          g.gain.setValueAtTime(k ? 0.06 : 0.35, t0);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + (k ? 0.25 : 1.1));
          o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + 1.2);
        });
      } catch (e) {}
    }
    function xyloKeyEl(i) { return $("xyloKeys").querySelector('[data-key="' + i + '"]'); }
    function buildXylo() {
      var box = $("xyloKeys"); if (!box || box.childNodes.length) return;
      XYLO.forEach(function (k, i) {
        var b = document.createElement("button");
        b.className = "xylo-key"; b.setAttribute("data-key", String(i));
        b.style.background = k.c; b.style.height = (96 - i * 5) + "%";
        b.textContent = k.n; b.setAttribute("aria-label", "Xylophone key " + k.n);
        b.addEventListener("pointerdown", function (e) { e.preventDefault(); hitXylo(i); });
        box.appendChild(b);
      });
    }
    function clearGlow() { for (var i = 0; i < 8; i++) { var k = xyloKeyEl(i); if (k) k.classList.remove("glow"); } }
    function hitXylo(i) {
      unlockAudio();
      var k = xyloKeyEl(i);
      if (k) { k.classList.add("hit"); setTimeout(function () { k.classList.remove("hit"); }, 140); }
      xyloNote(i);
      if (xy.mode === "follow") {
        if (i === xy.target) {
          xy.hits++;
          $("xyloMsg").textContent = "🎉 Yes! ⭐ " + xy.hits;
          tone(1319, 0.2, "triangle", 0.15, 0.15);
          clearGlow();
          xy.timers.push(setTimeout(nextGlow, 700));
        } else $("xyloMsg").textContent = "Tap the glowing key! ✨";
      } else if (xy.mode === "freeze") {
        if (xy.frozen) { $("xyloMsg").textContent = "🧊 Freeze! Don't play yet!"; }
      }
    }
    function nextGlow() {
      if (xy.mode !== "follow") return;
      clearGlow();
      var n = Math.floor(Math.random() * 8);
      if (n === xy.target) n = (n + 1) % 8;
      xy.target = n;
      var k = xyloKeyEl(n); if (k) k.classList.add("glow");
      $("xyloMsg").textContent = "Tap the glowing key! ✨";
    }
    function setXyloMode(mode) {
      xy.timers.forEach(clearTimeout); xy.timers = [];
      xy.mode = mode; xy.frozen = false; clearGlow();
      $("xyloFollowBtn").classList.toggle("on", mode === "follow");
      $("xyloFreezeBtn").classList.toggle("on", mode === "freeze");
      $("xyloFollowBtn").setAttribute("aria-pressed", mode === "follow" ? "true" : "false");
      $("xyloFreezeBtn").setAttribute("aria-pressed", mode === "freeze" ? "true" : "false");
      if (mode === "follow") { xy.hits = 0; xy.target = -1; nextGlow(); }
      else if (mode === "freeze") freezeRound();
      else $("xyloMsg").textContent = "Tap the keys to play!";
    }
    function freezeRound() {
      if (xy.mode !== "freeze") return;
      xy.frozen = false;
      $("xyloMsg").textContent = "🎵 Play along!";
      xy.timers.push(setTimeout(function () {
        if (xy.mode !== "freeze") return;
        xy.frozen = true; $("xyloMsg").textContent = "🧊 FREEZE!";
        xy.timers.push(setTimeout(freezeRound, 2500));
      }, 2500 + Math.random() * 2500));
    }
    function startXylo() { buildXylo(); setXyloMode("free"); }
    if ($("xyloFollowBtn")) $("xyloFollowBtn").addEventListener("click", function () { setXyloMode(xy.mode === "follow" ? "free" : "follow"); });
    if ($("xyloFreezeBtn")) $("xyloFreezeBtn").addEventListener("click", function () { setXyloMode(xy.mode === "freeze" ? "free" : "freeze"); });

    window.BlueyGamesTest = { current: function () { return current; }, mem: function () { return mem; }, quiz: function () { return quiz; }, pat: function () { return { level: pat.level, seq: pat.seq.slice(), accepting: pat.accepting, pos: pat.pos }; }, xy: function () { return { mode: xy.mode, target: xy.target, hits: xy.hits }; } };

    // Wire hub buttons: replace the old direct Keepy open/close handlers.
    var gameBtn = $("gameBtn");
    if (gameBtn) {
      gameBtn.addEventListener("click", openHub);
    }
    window.BlueyGamesHub = { showPicker: showPicker, closeHub: closeHub, launch: launch };
  })();

  window.TalkingBluey = { speak: speak, sarvamLangFor: sarvamLangFor, cleanSarvamKey: cleanSarvamKey, stopSpeaking: stopSpeaking, callGemini: callGemini, friendlyError: friendlyError,
    getSettings: function () { return settings; }, getState: function () { return state; }, isBusy: function () { return busy; },
    setBusy: function (b) { busy = !!b; }, isListening: function () { return listening; }, stopRecognition: stopRecognition,
    scheduleRestart: scheduleRestart, isHandsFree: function () { return handsFree; }, showReply: showReply, showHeard: showHeard,
    setStatus: setStatus, idleStatus: idleStatus, openSettings: openSettings, setKidInfo: function (fn) { kidInfo = fn; },
    scoreVoice: scoreVoice, setVoices: function (list) { voices = list || []; }, getVoices: function () { return voices; },
    langName: langName, emit: emit, pickBrightVoice: pickBrightVoice, onlineRate: onlineRate, getAudio: function () { return ttsAudio; }, toggleHandsFree: toggleHandsFree, isHandsFree: function () { return handsFree; }, ttsUrl: ttsUrl, splitChunks: splitChunks, parseBlueyJson: parseBlueyJson, playAction: playAction, setState: setState, pickVoice: pickVoice, handleUserText: handleUserText, handleUserAudio: handleUserAudio, callGeminiAudio: callGeminiAudio, startDance: startDance, stopDance: stopDance, currentDanceStyle: currentDanceStyle, startListening: startListening, resetMicMode: function () { preferMediaRecorder = IS_IOS_CHROME; } };
})();
