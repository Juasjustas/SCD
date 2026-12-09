// ---- Edit these ----
const CONFIG = {
  // Paste your Google Apps Script web app URL here (ends with /exec).
  // Leave empty to use the local test server (python server.py).
  SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyp_-sZLEu14w2sRA4cdlKdwEZF_p5mB9Q8mPpE9AET3h_7UPTZdc_iGpS0NyNQ8ZOX/exec",
  QUESTION: "Ar savižudiškumas visada yra patologiškas?",
  // Length of the seminar in minutes: the results timeline runs from 0 to this (and grows if it runs over)
  MINUTES: 40,
  // Must match LANES in apps-script/Code.gs and server.py
  LANES: ["Visiškai nesutinku", "Nesutinku", "Labiau nesutinku negu sutinku", "Neutralu",
          "Labiau sutinku negu nesutinku", "Sutinku", "Visiškai sutinku"],
  // Short versions for narrow places (timeline on phones)
  SHORT: ["Visiškai nesut.", "Nesutinku", "Labiau nesut.", "Neutralu", "Labiau sut.", "Sutinku", "Visiškai sut."],
};

// ---- Talking to the Sheet (no need to edit) ----
const API = {
  url: CONFIG.SCRIPT_URL || "/api",
  async get(params) {
    const r = await fetch(API.url + "?" + new URLSearchParams(params), { redirect: "follow" });
    return API.check(await r.json());
  },
  async post(body) {
    // text/plain keeps the browser from sending a CORS preflight, which Apps Script can't answer
    const r = await fetch(API.url, { method: "POST", redirect: "follow", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
    return API.check(await r.json());
  },
  check(j) {
    if (!j || !j.ok) { const e = new Error((j && j.error) || "error"); e.code = j && j.error; throw e; }
    return j;
  },
};
