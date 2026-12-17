const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID, createHash } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const run = promisify(execFile);

const MODIFIER_ORDER = new Map([
    [162, 0], [17, 1], [163, 2],
    [91, 3], [92, 4],
    [164, 5], [18, 6], [165, 7],
    [160, 8], [16, 9], [161, 10],
]);

const VK_LABELS = new Map([
    [8, "Backspace"],
    [9, "Tab"],
    [12, "Clear"],
    [13, "Enter"],
    [16, "Shift"],
    [17, "Ctrl"],
    [18, "Alt"],
    [19, "Pause"],
    [20, "Caps Lock"],
    [27, "Esc"],
    [32, "Space"],
    [33, "Page Up"],
    [34, "Page Down"],
    [35, "End"],
    [36, "Home"],
    [37, "Left"],
    [38, "Up"],
    [39, "Right"],
    [40, "Down"],
    [44, "Print Screen"],
    [45, "Insert"],
    [46, "Delete"],
    [91, "Win"],
    [92, "Right Win"],
    [93, "Menu"],
    [106, "Numpad *"],
    [107, "Numpad +"],
    [109, "Numpad -"],
    [110, "Numpad ."],
    [111, "Numpad /"],
    [144, "Num Lock"],
    [145, "Scroll Lock"],
    [160, "Shift"],
    [161, "Right Shift"],
    [162, "Ctrl"],
    [163, "Right Ctrl"],
    [164, "Alt"],
    [165, "Right Alt"],
    [186, ";"],
    [187, "="],
    [188, ","],
    [189, "-"],
    [190, "."],
    [191, "/"],
    [192, "`"],
    [219, "["],
    [220, "\\"],
    [221, "]"],
    [222, "'"],
]);

function formatVk(vk) {
    if (VK_LABELS.has(vk)) return VK_LABELS.get(vk);
    if ((vk >= 48 && vk <= 57) || (vk >= 65 && vk <= 90)) return String.fromCharCode(vk);
    if (vk >= 96 && vk <= 105) return "Numpad " + (vk - 96);
    if (vk >= 112 && vk <= 135) return "F" + (vk - 111);
    return "VK " + vk;
}

function parseShortcutChord(raw) {
    if (typeof raw !== "string" || !raw.length) {
        throw new Error("The Wispr Flow Hands-Free shortcut is invalid. Choose a standard keyboard shortcut in Wispr Flow settings.");
    }
    const tokens = raw.split("+");
    if (tokens.length < 1 || tokens.length > 5) {
        throw new Error("The Wispr Flow Hands-Free shortcut must use between 1 and 5 keys. Choose a standard keyboard shortcut in Wispr Flow settings.");
    }
    const seen = new Set();
    const parsed = [];
    for (const token of tokens) {
        if (!/^\d+$/.test(token)) {
            throw new Error("The Wispr Flow Hands-Free shortcut contains an invalid key code. Choose a standard keyboard shortcut in Wispr Flow settings.");
        }
        const vk = Number(token);
        if (!Number.isSafeInteger(vk) || vk < 7 || vk > 254) {
            throw new Error("The Wispr Flow Hands-Free shortcut uses an unsupported key (such as a mouse button). Choose a keyboard shortcut in Wispr Flow settings.");
        }
        if (seen.has(vk)) {
            throw new Error("The Wispr Flow Hands-Free shortcut contains duplicate keys. Reset it in Wispr Flow settings.");
        }
        seen.add(vk);
        parsed.push(vk);
    }
    const keys = parsed.slice().sort((a, b) => {
        const rankA = MODIFIER_ORDER.has(a) ? MODIFIER_ORDER.get(a) : 100;
        const rankB = MODIFIER_ORDER.has(b) ? MODIFIER_ORDER.get(b) : 100;
        return rankA - rankB;
    });
    const label = keys.map(formatVk).join(" + ");
    const isDefault = keys.length === 3 && keys[0] === 162 && keys[1] === 91 && keys[2] === 32;
    return { keys, label, isDefault };
}

function resolveHandsFreeShortcut(config) {
    if (config?.prefs?.user?.handsFreeShortcutRemoved === true) {
        throw new Error("Enable a Hands-Free shortcut in Wispr Flow settings, then try again.");
    }
    const shortcuts = config?.prefs?.user?.shortcuts;
    if (!shortcuts || typeof shortcuts !== "object" || Array.isArray(shortcuts)) {
        throw new Error("Enable a Hands-Free shortcut in Wispr Flow settings, then try again.");
    }
    const candidates = Object.entries(shortcuts)
        .filter(([, action]) => action === "popo")
        .map(([chord]) => chord);
    if (candidates.length === 0) {
        throw new Error("Enable a Hands-Free shortcut in Wispr Flow settings, then try again.");
    }
    let firstValid = null;
    let firstError = null;
    for (const chord of candidates) {
        try {
            const parsed = parseShortcutChord(chord);
            if (parsed.isDefault) return parsed;
            if (!firstValid) firstValid = parsed;
        } catch (error) {
            if (!firstError) firstError = error;
        }
    }
    if (firstValid) return firstValid;
    throw firstError;
}

function readWisprConfig() {
    const appData = process.env.APPDATA;
    if (!appData) {
        throw new Error("Wispr Flow settings were not found. Open Wispr Flow and set a Hands-Free shortcut.");
    }
    try {
        return JSON.parse(fs.readFileSync(path.join(appData, "Wispr Flow", "config.json"), "utf8"));
    } catch (error) {
        if (error?.code === "ENOENT") {
            throw new Error("Wispr Flow settings were not found. Open Wispr Flow and set a Hands-Free shortcut.");
        }
        throw new Error("Could not read Wispr Flow settings. Check Wispr Flow and try again.");
    }
}

function classifyHistoryError(error) {
    if (error?.historyCode) return error;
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
    if (!process.env.APPDATA) {
        throw classifyHistoryError(new Error("ENOENT"));
    }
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

async function shortcut(stopping = false, fallbackResolved = null) {
    if (process.platform !== "win32") throw new Error("Wispr requires Windows.");
    let resolved;
    try {
        resolved = resolveHandsFreeShortcut(readWisprConfig());
    } catch (error) {
        if (stopping && fallbackResolved) resolved = fallbackResolved;
        else throw error;
    }
    const args = resolved.isDefault ? ["--toggle"] : ["--toggle", "--keys", resolved.keys.join(",")];
    try {
        await run(path.join(__dirname, "assets", "WindowsShortcut.exe"), args, { windowsHide: true, timeout: 4000 });
        return { resolved };
    } catch (error) {
        // Exit 12 is reserved for foreground/key checks BEFORE SendInput.
        if (stopping && error.code === 12) return { retry: true };
        if (stopping) return { uncertain: true };
        throw new Error(error.stderr?.trim() || "Windows could not send the Wispr shortcut.");
    }
}

async function checkSetup() {
    const helperPath = path.join(__dirname, "assets", "WindowsShortcut.exe");
    let platformHelper;
    let wisprRunning;

    if (process.platform !== "win32") {
        platformHelper = { id: "platform-helper", label: "Windows helper", ok: false, detail: "Wispr Flow requires Windows." };
        wisprRunning = { id: "wispr-running", label: "Wispr Flow app", ok: false, detail: "Could not check Wispr Flow because the Windows helper is unavailable." };
    } else if (!fs.existsSync(helperPath)) {
        platformHelper = { id: "platform-helper", label: "Windows helper", ok: false, detail: "Windows shortcut helper is missing (assets/WindowsShortcut.exe)." };
        wisprRunning = { id: "wispr-running", label: "Wispr Flow app", ok: false, detail: "Could not check Wispr Flow because the Windows helper is missing." };
    } else {
        try {
            await run(helperPath, ["--probe"], { windowsHide: true, timeout: 4000 });
            platformHelper = { id: "platform-helper", label: "Windows helper", ok: true, detail: "Windows shortcut helper is ready." };
            wisprRunning = { id: "wispr-running", label: "Wispr Flow app", ok: true, detail: "Wispr Flow is running." };
        } catch (error) {
            if (error?.code === 10) {
                platformHelper = { id: "platform-helper", label: "Windows helper", ok: true, detail: "Windows shortcut helper is ready." };
                wisprRunning = {
                    id: "wispr-running",
                    label: "Wispr Flow app",
                    ok: false,
                    detail: error.stderr?.trim() || "Open Wispr Flow for Windows, then try again.",
                };
            } else {
                const sanitizedDetail = error?.stderr?.trim()
                    || (error?.killed ? "Windows shortcut helper timed out."
                        : error?.code === "EACCES" || error?.code === "EPERM"
                            ? "Windows blocked the shortcut helper from running."
                            : "Windows shortcut helper failed to run.");
                platformHelper = {
                    id: "platform-helper",
                    label: "Windows helper",
                    ok: false,
                    detail: sanitizedDetail,
                };
                wisprRunning = {
                    id: "wispr-running",
                    label: "Wispr Flow app",
                    ok: false,
                    detail: "Could not check Wispr Flow because the Windows helper failed.",
                };
            }
        }
    }

    let shortcutLabel = null;
    let wisprShortcut;
    try {
        const resolved = resolveHandsFreeShortcut(readWisprConfig());
        shortcutLabel = resolved.label;
        wisprShortcut = { id: "wispr-shortcut", label: "Hands-free shortcut", ok: true, detail: "Detected: " + resolved.label };
    } catch (error) {
        wisprShortcut = {
            id: "wispr-shortcut",
            label: "Hands-free shortcut",
            ok: false,
            detail: error?.message || "Could not determine the Wispr Flow Hands-Free shortcut.",
        };
    }

    let wisprHistory;
    try {
        history("SELECT rowid, timestamp, status, duration, pastedText, formattedText FROM History ORDER BY rowid DESC LIMIT 1");
        wisprHistory = { id: "wispr-history", label: "Local history database", ok: true, detail: "Local history database is readable." };
    } catch (error) {
        wisprHistory = {
            id: "wispr-history",
            label: "Local history database",
            ok: false,
            detail: classifyHistoryError(error).message,
        };
    }

    const checks = [platformHelper, wisprRunning, wisprShortcut, wisprHistory];
    return {
        ok: checks.every(c => c.ok),
        shortcutLabel,
        checks,
    };
}

exports.resolveHandsFreeShortcut = resolveHandsFreeShortcut;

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
    ctx.handle("check-setup", () => checkSetup());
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
    ctx.handle("recording-state", (input) => {
        if (busy) return { active: true, busy: true };
        if (input?.ownedOnly === true && (!session || session.stopped)) {
            return { active: false, uncertain: false };
        }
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
        const { resolved } = await shortcut();
        const deadline = Date.now() + 3000;
        const waits = [80, 100, 125];
        for (let attempt = 0; ; attempt++) {
            let row = null;
            try {
                row = latest();
            } catch (error) {
                if (error?.historyCode !== "locked") throw error;
            }
            if (row && row.id !== before?.id && recording(row) && Date.parse(row.timestamp) >= started - 1000) {
                session = { id: row.id, timestamp: row.timestamp, token: randomUUID(), started, shortcut: resolved };
                return { token: session.token };
            }
            if (Date.now() >= deadline) break;
            await delay(waits[Math.min(attempt, waits.length - 1)]);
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
            const outcome = await shortcut(true, current.shortcut);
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
        const row = history("SELECT rowid AS id, timestamp, status, duration, pastedText, formattedText FROM History ORDER BY rowid DESC LIMIT 1");
        if (!sameRow(row, current) || row.status === "dismissed") return { cancelled: true };
        const texts = transcriptTexts(row);
        const transcript = texts.find(text => text?.trim());
        const digests = texts.filter(text => text?.trim()).map(text =>
            createHash("sha256").update(text.replace(/\r\n/g, "\n").trim()).digest("hex"));
        return digests.length
            ? { ready: true, digests, transcript }
            : emptyResult(row, current) ?? (recording(row) ? { ready: false, stillRecording: true } : { ready: false });
    });
};
