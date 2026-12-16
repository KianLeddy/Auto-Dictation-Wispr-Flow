const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID, createHash } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const run = promisify(execFile);

function classifyHistoryError(error) {
    const text = String(error?.message || error || "");
    if (/unable to open database file|ENOENT|SQLITE_CANTOPEN/i.test(text)) {
        const err = new Error("Wispr Flow history was not found. Open Wispr Flow with local history enabled, or type your answer.");
        err.historyCode = "missing";
        return err;
    }
    if (/database is locked|database is busy|SQLITE_BUSY|SQLITE_LOCKED/i.test(text) || error?.errcode === 5 || error?.errcode === 6) {
        const err = new Error("Wispr Flow history is temporarily busy. Try again, or type your answer.");
        err.historyCode = "locked";
        return err;
    }
    if (/no such table|no such column|not a database|malformed|SQLITE_CORRUPT/i.test(text)) {
        const err = new Error("Wispr Flow history format is incompatible with this plugin version.");
        err.historyCode = "incompatible";
        return err;
    }
    const err = new Error(text || "Could not read Wispr Flow history.");
    err.historyCode = "unavailable";
    return err;
}

function history(sql, ...args) {
    const { DatabaseSync } = require("node:sqlite");
    let db;
    try {
        db = new DatabaseSync(path.join(process.env.APPDATA, "Wispr Flow", "flow.sqlite"), { readOnly: true, timeout: 500 });
        return db.prepare(sql).get(...args);
    } catch (error) {
        throw classifyHistoryError(error);
    } finally {
        try { db?.close(); } catch {}
    }
}

function latest() {
    return history("SELECT rowid AS id, timestamp, status, duration FROM History ORDER BY rowid DESC LIMIT 1");
}

function recording(row) {
    return row && row.status === null && row.duration === null;
}

async function shortcut(stopping = false) {
    if (process.platform !== "win32") throw new Error("Wispr requires Windows.");
    let config;
    try {
        config = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "Wispr Flow", "config.json"), "utf8"));
    } catch (error) {
        if (error?.code === "ENOENT") {
            throw new Error("Wispr Flow settings were not found. Open Wispr Flow and set the hands-free shortcut (Ctrl + Win + Space).");
        }
        throw new Error("Could not read Wispr Flow settings. Check Wispr Flow and try again.");
    }
    if (config.prefs?.user?.shortcuts?.["162+32+91"] !== "popo") {
        throw new Error("Check the Wispr hands-free shortcut (Ctrl + Win + Space).");
    }
    try {
        await run(path.join(__dirname, "assets", "WindowsShortcut.exe"), ["--toggle"], { windowsHide: true, timeout: 4000 });
    } catch (error) {
        // Exit 12 is reserved for foreground/key checks BEFORE SendInput.
        if (stopping && error.code === 12) return { retry: true };
        if (stopping) return { uncertain: true };
        throw new Error(error.stderr?.trim() || "Windows could not send the Wispr shortcut.");
    }
}

exports.activate = (ctx) => {
    // A recovery bookmark contains no audio, transcript, draft or credentials.
    // Only an explicit review request can read it, never the submission path.
    const marker = ctx.dataDirectory && path.join(ctx.dataDirectory, "pending-recording.json");
    function bookmark() {
        if (!marker) return null;
        try {
            const entry = JSON.parse(fs.readFileSync(marker, "utf8"));
            return Number.isSafeInteger(entry.id) && typeof entry.timestamp === "string" &&
                typeof entry.key === "string" ? entry : null;
        } catch { return null; }
    }
    function remember(current) {
        if (!marker || current.key) return;
        const temp = marker + "." + randomUUID();
        try {
            const entry = { id: current.id, timestamp: current.timestamp, key: randomUUID() };
            fs.mkdirSync(ctx.dataDirectory, { recursive: true });
            fs.writeFileSync(temp, JSON.stringify(entry), { flag: "wx" });
            fs.renameSync(temp, marker);
            current.key = entry.key;
        } catch {
            // A read-only data directory must not prevent stopping the microphone.
            try { fs.rmSync(temp, { force: true }); } catch {}
        }
    }
    ctx.handle("forget-recording", ({ key }) => {
        if (key && bookmark()?.key === key) fs.rmSync(marker, { force: true });
        return { ok: true };
    });
    ctx.handle("recover-recording", ({ key }) => {
        const saved = bookmark();
        if (!saved || saved.key !== key) throw new Error("Recovery entry changed.");
        const row = history("SELECT status, pastedText, formattedText FROM History WHERE rowid = ? AND timestamp = ?", saved.id, saved.timestamp);
        if (!row || row.status === "dismissed") return { cancelled: true };
        return emptyResult(row, saved) ?? { transcript: transcriptTexts(row).find(text => text?.trim()) || null };
    });
    ctx.handle("get-settings", () => {
        const recoveryKey = bookmark()?.key;
        try {
            const raw = fs.readFileSync(path.join(ctx.dataDirectory, "settings.json"), "utf8");
            return { recoveryKey, autoWispr: JSON.parse(raw)?.autoWispr === true };
        } catch (error) {
            if (error.code === "ENOENT") return { recoveryKey, autoWispr: false };
            throw error;
        }
    });
    ctx.handle("set-auto-wispr", ({ autoWispr }) => {
        if (typeof autoWispr !== "boolean") throw new Error("Expected a boolean.");
        fs.mkdirSync(ctx.dataDirectory, { recursive: true });
        const temp = path.join(ctx.dataDirectory, randomUUID() + ".tmp");
        try {
            fs.writeFileSync(temp, JSON.stringify({ autoWispr }), { flag: "wx" });
            fs.renameSync(temp, path.join(ctx.dataDirectory, "settings.json"));
        } finally {
            fs.rmSync(temp, { force: true });
        }
        return { autoWispr };
    });
    let session;
    let ignored;
    let busy = false;
    function sameRow(row, other) {
        return Boolean(row && other && row.id === other.id && row.timestamp === other.timestamp);
    }
    // Empty History entries can outlive a failed start. Only a recording
    // we started can block a manual answer. Avoid toggling unknown sessions.
    function state(row) {
        if (!recording(row) || sameRow(row, ignored) || Date.now() - Date.parse(row.timestamp) >= 22 * 60000) {
            return { active: false, uncertain: false };
        }
        const owned = sameRow(row, session);
        return { active: owned, uncertain: !owned, id: row.id, timestamp: row.timestamp };
    }
    function exclusive(handler) {
        return async input => {
            if (busy) throw new Error("Wispr is still handling a shortcut.");
            busy = true;
            try { return await handler(input); }
            finally { busy = false; }
        };
    }
    function check(token) {
        if (!session || token !== session.token) throw new Error("This recording is no longer available.");
        return session;
    }
    ctx.handle("recording-state", () => {
        if (busy) return { active: true, busy: true };
        try {
            return state(latest());
        } catch (error) {
            // If we started a recording and history became unreadable, hold submissions for review.
            // When idle, missing/locked/incompatible history must not block typed answers.
            if (session && !session.stopped) {
                return { active: true, uncertain: true, unavailable: error.historyCode || "unavailable", message: error.message };
            }
            return { active: false, uncertain: false, unavailable: error.historyCode || "unavailable" };
        }
    });
    ctx.handle("reset-recording", exclusive(async reference => {
        if (reference?.unavailable && session && !session.stopped) {
            session = undefined;
            return { ok: true };
        }
        const row = latest();
        if (!sameRow(row, reference) || !recording(row)) {
            throw new Error("Wispr changed since the check. Check the Flow Bar again.");
        }
        ignored = row;
        if (sameRow(row, session)) session = undefined;
        return { ok: true };
    }));
    ctx.handle("toggle", exclusive(async () => {
        let active = false;
        try {
            active = state(latest()).active;
        } catch {
            active = Boolean(session && !session.stopped);
        }
        if (active) throw new Error("Finish the current question recording first.");
        await shortcut();
        return { ok: true };
    }));
    ctx.handle("start", exclusive(async () => {
        const before = latest();
        const previous = state(before);
        if (previous.active || previous.uncertain) return { recovery: previous };
        const started = Date.now();
        await shortcut();
        for (let attempt = 0; attempt < 24; attempt++) {
            await delay(125);
            const row = latest();
            if (row && row.id !== before?.id && recording(row) && Date.parse(row.timestamp) >= started - 1000) {
                session = { id: row.id, timestamp: row.timestamp, token: randomUUID(), started };
                return { token: session.token };
            }
        }
        throw new Error("Could not confirm recording. Check the Flow Bar before continuing.");
    }));
    ctx.handle("stop", exclusive(async ({ token }) => {
        const current = check(token);
        if (current.stopped) throw new Error("Already stopped. Check the Flow Bar.");
        remember(current);
        const remaining = 900 - (Date.now() - current.started);
        if (remaining > 0) await delay(remaining);
        const row = latest();
        if (!sameRow(row, current) || (recording(row) && Date.now() - current.started > 20 * 60000)) {
            throw new Error("Recording changed. Review your answer before submitting.");
        }
        // A second toggle after a manual stop would start a fresh recording.
        current.manual = !recording(row);
        if (!current.manual) {
            const outcome = await shortcut(true);
            if (outcome?.retry) return { ...outcome, key: current.key };
            // Never toggle a second time when delivery is unknown.
            if (outcome?.uncertain) {
                current.stopped = true;
                return { ...outcome, key: current.key };
            }
        }
        current.stopped = true;
        return { ok: true, manual: current.manual, key: current.key };
    }));
    // An empty raw result can be intermediate. Check completion metadata
    // separately so older Wispr schemas still support normal transcription.
    function emptyResult(row, reference) {
        if (row.status !== "raw_transcript" && row.status !== "formatted") return null;
        try {
            const info = history(
                "SELECT speechDuration, numWords, e2eLatency, duration, length(trim(asrText)) AS rawLength, " +
                "length(trim(serverFinalizedText)) AS finalLength FROM History " +
                "WHERE rowid = ? AND timestamp = ? AND status = ? AND trim(coalesce(pastedText,'')) = '' AND trim(coalesce(formattedText,'')) = ''",
                reference.id, reference.timestamp, row.status);
            if (info?.numWords === 0 && info.duration > 0 && info.e2eLatency > 0 &&
                !info.rawLength && info.finalLength === 0) {
                return { empty: true, silent: info.speechDuration === 0 };
            }
        } catch { /* Missing optional metadata cannot establish silence. */ }
        return null;
    }
    function transcriptTexts(row) {
        return [row.pastedText, row.status === "formatted" ? row.formattedText : null];
    }
    ctx.handle("result", ({ token }) => {
        const current = check(token);
        if (!current.stopped) throw new Error("Stop the recording first.");
        const row = history("SELECT rowid AS id, timestamp, status, pastedText, formattedText FROM History ORDER BY rowid DESC LIMIT 1");
        if (!sameRow(row, current) || row.status === "dismissed") return { cancelled: true };
        const texts = transcriptTexts(row);
        const transcript = texts.find(text => text?.trim());
        const digests = texts.filter(text => text?.trim()).map(text =>
            createHash("sha256").update(text.replace(/\r\n/g, "\n").trim()).digest("hex"));
        return digests.length ? { ready: true, digests, transcript } : emptyResult(row, current) ?? { ready: false };
    });
};
