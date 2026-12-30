let appData = {
    folders: [
        { id: 'f1', name: 'Work Project', isOpen: true }
    ],
    lists: [
        { id: '1', name: 'General', folderId: null },
        { id: '2', name: 'Tasks', folderId: 'f1' },
        { id: '3', name: 'Meeting Notes', folderId: 'f1' }
    ],
    activeListId: '1',
    tasks: []
};

let currentEditingTaskId = null;
let currentNotesTaskId = null;
let currentChecklistTaskId = null;
let currentNotesLinksDraft = [];
let currentNotesEditingLinkId = null;
let currentModalDatePickerMonth = null;
let activeDatePickerContext = null;
let activeDatePickerAnchorId = null;
let currentInlineDateTaskId = null;
let bulkMode = false;
let bulkSelection = new Set();
let pendingDialogResolver = null;
let activeDialogOptions = null;
let recurrenceDraft = createDefaultRecurrence();
let sidebarDrag = null;
let sidebarEditMode = false;
let notesDrag = null;
let noteFolderDrag = null;
let notesEditMode = false;
let activeNoteId = null;
let noteSaveTimer = null;
let activeDashboardTab = 'day';

// --- HOME SCOPE (All / Personal / CBF) ---
// One-click switch on the Home tabs. Display only: it never changes task data.
// Keep isTaskCBF in step with isStoaTaskCBF in Stru/sync.js.
const DASHBOARD_SCOPE_STORAGE_KEY = 'stoa:dashboardScope';
const DASHBOARD_SCOPES = ['all', 'personal', 'cbf'];
let dashboardScope = (() => {
    try {
        const saved = localStorage.getItem(DASHBOARD_SCOPE_STORAGE_KEY);
        return DASHBOARD_SCOPES.includes(saved) ? saved : 'all';
    } catch { return 'all'; }
})();

const RECURRENCE_WEEKDAY_ORDER = ['1', '2', '3', '4', '5', '6', '0'];
const RECURRENCE_WEEKDAY_SHORT = {
    '0': 'Sun',
    '1': 'Mon',
    '2': 'Tue',
    '3': 'Wed',
    '4': 'Thu',
    '5': 'Fri',
    '6': 'Sat'
};
const RECURRENCE_WEEKDAY_LONG = {
    '0': 'Sunday',
    '1': 'Monday',
    '2': 'Tuesday',
    '3': 'Wednesday',
    '4': 'Thursday',
    '5': 'Friday',
    '6': 'Saturday'
};
const RECURRENCE_ORDINAL_LABELS = {
    '1': '1st',
    '2': '2nd',
    '3': '3rd',
    '4': '4th',
    'last': 'last'
};
const CLOUD_STORAGE_API_URL = 'https://api.sadhanas.app';
const APP_STORAGE_KEY = 'stoa:data';
const LOCAL_STORAGE_KEY = 'stoa:backup';
const SIDEBAR_WIDTH_STORAGE_KEY = 'stoa:sidebar-width';
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 420;

function createDefaultRecurrence(overrides = {}) {
    return {
        enabled: false,
        unit: 'day',
        interval: 1,
        recurringDays: [],
        monthlyMode: 'dayOfMonth',
        dayOfMonth: null,
        ordinal: null,
        weekday: null,
        yearlyMonth: null,
        yearlyDay: null,
        createOnComplete: true,
        recurForever: true,
        updateStatusTo: null,
        ...overrides
    };
}

function cloneRecurrence(recurrence) {
    const normalized = normalizeRecurrence(recurrence);
    return {
        ...normalized,
        recurringDays: [...normalized.recurringDays]
    };
}

function parseDateString(dateString) {
    if (!dateString) return null;
    const [year, month, day] = dateString.split('-').map(Number);
    if (!year || !month || !day) return null;
    return new Date(year, month - 1, day);
}

function formatDateInputValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getBaseTaskDate(task, dueDateOverride = null) {
    const dueDate = dueDateOverride !== null ? dueDateOverride : task?.dueDate;
    const parsedDueDate = parseDateString(dueDate);
    if (parsedDueDate) return parsedDueDate;

    const createdAt = task?.createdAt ? new Date(task.createdAt) : null;
    if (createdAt && !Number.isNaN(createdAt.getTime())) {
        return new Date(createdAt.getFullYear(), createdAt.getMonth(), createdAt.getDate());
    }

    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

function clampInteger(value, fallback, min, max = null) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isNaN(parsed)) return fallback;
    const clampedMin = Math.max(parsed, min);
    return max === null ? clampedMin : Math.min(clampedMin, max);
}

function sortRecurringDays(days) {
    const uniqueDays = Array.from(new Set((Array.isArray(days) ? days : []).map(String)));
    return RECURRENCE_WEEKDAY_ORDER.filter(day => uniqueDays.includes(day));
}

function getOrdinalForDate(date) {
    const sameWeekdayNextWeek = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7);
    if (sameWeekdayNextWeek.getMonth() !== date.getMonth()) {
        return 'last';
    }

    return String(Math.min(4, Math.ceil(date.getDate() / 7)));
}

function normalizeRecurrence(recurrenceValue, task = null) {
    const baseDate = getBaseTaskDate(task);
    const fallbackWeekday = String(baseDate.getDay());
    const fallbackDayOfMonth = baseDate.getDate();
    const fallbackOrdinal = getOrdinalForDate(baseDate);

    if (!recurrenceValue || recurrenceValue === 'none') {
        return createDefaultRecurrence();
    }

    if (typeof recurrenceValue === 'string') {
        const legacyDays = sortRecurringDays(task?.recurringDays || []);
        switch (recurrenceValue) {
            case 'daily':
                return createDefaultRecurrence({
                    enabled: true,
                    unit: 'day',
                    interval: 1
                });
            case 'weekly':
                return createDefaultRecurrence({
                    enabled: true,
                    unit: 'week',
                    interval: 1,
                    recurringDays: legacyDays.length ? legacyDays : [fallbackWeekday]
                });
            case 'biweekly':
                return createDefaultRecurrence({
                    enabled: true,
                    unit: 'week',
                    interval: 2,
                    recurringDays: legacyDays.length ? legacyDays : [fallbackWeekday]
                });
            case 'monthly':
                return createDefaultRecurrence({
                    enabled: true,
                    unit: 'month',
                    interval: 1,
                    monthlyMode: 'dayOfMonth',
                    dayOfMonth: fallbackDayOfMonth
                });
            case 'yearly':
                return createDefaultRecurrence({
                    enabled: true,
                    unit: 'year',
                    interval: 1
                });
            default:
                return createDefaultRecurrence();
        }
    }

    const normalized = createDefaultRecurrence();
    normalized.enabled = !!recurrenceValue.enabled;
    normalized.unit = ['day', 'week', 'month', 'year'].includes(recurrenceValue.unit)
        ? recurrenceValue.unit
        : 'day';
    normalized.interval = clampInteger(recurrenceValue.interval, 1, 1);
    normalized.recurringDays = sortRecurringDays(recurrenceValue.recurringDays);
    normalized.monthlyMode = recurrenceValue.monthlyMode === 'ordinalWeekday' ? 'ordinalWeekday' : 'dayOfMonth';
    normalized.dayOfMonth = recurrenceValue.dayOfMonth == null
        ? null
        : clampInteger(recurrenceValue.dayOfMonth, fallbackDayOfMonth, 1, 31);
    normalized.ordinal = ['1', '2', '3', '4', 'last'].includes(recurrenceValue.ordinal)
        ? recurrenceValue.ordinal
        : null;
    normalized.weekday = Object.prototype.hasOwnProperty.call(RECURRENCE_WEEKDAY_LONG, String(recurrenceValue.weekday))
        ? String(recurrenceValue.weekday)
        : null;
    normalized.createOnComplete = recurrenceValue.createOnComplete !== false;
    normalized.recurForever = recurrenceValue.recurForever !== false;
    normalized.updateStatusTo = STATUS_VALUES.includes(recurrenceValue.updateStatusTo)
        ? recurrenceValue.updateStatusTo
        : null;

    if (normalized.unit === 'year') {
        normalized.yearlyMonth = recurrenceValue.yearlyMonth == null
            ? null
            : clampInteger(recurrenceValue.yearlyMonth, 1, 1, 12);
        normalized.yearlyDay = recurrenceValue.yearlyDay == null || normalized.yearlyMonth == null
            ? null
            : clampInteger(recurrenceValue.yearlyDay, 1, 1, getDaysInMonth(2024, normalized.yearlyMonth - 1));
        if (normalized.yearlyDay == null) normalized.yearlyMonth = null;
    }

    if (normalized.unit === 'week' && normalized.enabled && normalized.recurringDays.length === 0) {
        normalized.recurringDays = [fallbackWeekday];
    }

    if (normalized.unit === 'month') {
        if (normalized.monthlyMode === 'dayOfMonth') {
            normalized.dayOfMonth = normalized.dayOfMonth || fallbackDayOfMonth;
            normalized.ordinal = null;
            normalized.weekday = null;
        } else {
            normalized.dayOfMonth = null;
            normalized.ordinal = normalized.ordinal || fallbackOrdinal;
            normalized.weekday = normalized.weekday || fallbackWeekday;
        }
    } else {
        normalized.monthlyMode = 'dayOfMonth';
        normalized.dayOfMonth = normalized.dayOfMonth ?? null;
        normalized.ordinal = null;
        normalized.weekday = null;
    }

    return normalized;
}

function normalizeTask(task) {
    return {
        ...task,
        taskType: normalizeTaskType(task.taskType),
        links: normalizeTaskLinks(task.links),
        checklist: Array.isArray(task.checklist) ? task.checklist : [],
        subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
        isExpanded: typeof task.isExpanded === 'boolean' ? task.isExpanded : false,
        recurrence: normalizeRecurrence(task.recurrence, task)
    };
}

function normalizeTaskType(taskType) {
    return TASK_TYPE_OPTIONS.some(option => option.value === taskType) ? taskType : '';
}

function normalizeTaskLinks(links) {
    if (!Array.isArray(links)) return [];

    return links
        .filter(link => link && typeof link === 'object')
        .map(link => {
            const title = typeof link.title === 'string' ? link.title.trim() : '';
            const url = typeof link.url === 'string' ? link.url.trim() : '';
            if (!title || !url) return null;

            return {
                id: typeof link.id === 'string' && link.id.trim() ? link.id : Date.now().toString() + Math.random(),
                title,
                url
            };
        })
        .filter(Boolean);
}

function hasTaskNotesContent(task) {
    return !!(task?.description && task.description.trim()) ||
        normalizeTaskLinks(task?.links).length > 0;
}

function getChecklistStats(task) {
    const checklist = Array.isArray(task?.checklist) ? task.checklist : [];
    return {
        total: checklist.length,
        completed: checklist.filter(item => item?.done).length
    };
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function ensureUrlProtocol(url) {
    const trimmed = url.trim();
    if (!trimmed) return '';
    return /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function getLinkDomain(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch (error) {
        return '';
    }
}

function isRecurringTask(task) {
    return !!normalizeRecurrence(task?.recurrence, task).enabled;
}

function joinReadableList(values) {
    if (values.length <= 1) return values[0] || '';
    if (values.length === 2) return `${values[0]} and ${values[1]}`;
    return `${values.slice(0, -1).join(', ')}, and ${values[values.length - 1]}`;
}

function getRecurrenceSummary(recurrenceValue, dueDate = '', task = null) {
    const recurrence = normalizeRecurrence(recurrenceValue, task ? { ...task, dueDate: dueDate || task.dueDate } : { dueDate });
    if (!recurrence.enabled) return 'No recurrence';

    if (recurrence.unit === 'day') {
        return recurrence.interval === 1 ? 'Every day' : `Every ${recurrence.interval} days`;
    }

    if (recurrence.unit === 'week') {
        const base = recurrence.interval === 1 ? 'Every week' : `Every ${recurrence.interval} weeks`;
        const selectedDays = recurrence.recurringDays.map(day => RECURRENCE_WEEKDAY_SHORT[day]).filter(Boolean);
        return selectedDays.length ? `${base} on ${joinReadableList(selectedDays)}` : base;
    }

    if (recurrence.unit === 'month') {
        const base = recurrence.interval === 1 ? 'Monthly' : `Every ${recurrence.interval} months`;
        if (recurrence.monthlyMode === 'ordinalWeekday') {
            const ordinal = RECURRENCE_ORDINAL_LABELS[recurrence.ordinal] || 'last';
            const weekday = RECURRENCE_WEEKDAY_LONG[recurrence.weekday] || 'day';
            return `${base} on the ${ordinal} ${weekday}`;
        }

        const baseDate = getBaseTaskDate(task, dueDate);
        const dayOfMonth = recurrence.dayOfMonth || baseDate.getDate();
        return `${base} on day ${dayOfMonth}`;
    }

    const baseDate = recurrence.yearlyMonth
        ? new Date(2024, recurrence.yearlyMonth - 1, recurrence.yearlyDay)
        : getBaseTaskDate(task, dueDate);
    const formattedDate = baseDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric'
    });
    return recurrence.interval === 1
        ? `Yearly on ${formattedDate}`
        : `Every ${recurrence.interval} years on ${formattedDate}`;
}

function startOfWeek(date) {
    const result = new Date(date);
    const day = result.getDay();
    const offset = day === 0 ? -6 : 1 - day;
    result.setDate(result.getDate() + offset);
    result.setHours(0, 0, 0, 0);
    return result;
}

function getDaysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
}

function resolveMonthOffset(date, monthsToAdd) {
    const totalMonths = (date.getFullYear() * 12) + date.getMonth() + monthsToAdd;
    return {
        year: Math.floor(totalMonths / 12),
        monthIndex: totalMonths % 12
    };
}

function getMonthlyDayOccurrence(date, monthsToAdd, targetDay) {
    const targetMonth = resolveMonthOffset(date, monthsToAdd);
    const clampedDay = Math.min(targetDay, getDaysInMonth(targetMonth.year, targetMonth.monthIndex));
    return new Date(targetMonth.year, targetMonth.monthIndex, clampedDay);
}

function getOrdinalWeekdayOccurrence(year, monthIndex, ordinal, weekday) {
    const matches = [];
    const targetWeekday = Number(weekday);
    const daysInMonth = getDaysInMonth(year, monthIndex);

    for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, monthIndex, day);
        if (date.getDay() === targetWeekday) {
            matches.push(day);
        }
    }

    if (!matches.length) {
        return new Date(year, monthIndex, daysInMonth);
    }

    if (ordinal === 'last') {
        return new Date(year, monthIndex, matches[matches.length - 1]);
    }

    const ordinalIndex = Math.max(0, Number(ordinal) - 1);
    const chosenDay = matches[ordinalIndex] || matches[matches.length - 1];
    return new Date(year, monthIndex, chosenDay);
}

function getNextWeeklyOccurrence(baseDate, recurrence) {
    const selectedDays = recurrence.recurringDays.length
        ? recurrence.recurringDays
        : [String(baseDate.getDay())];
    const anchorWeekStart = startOfWeek(baseDate);
    const oneWeekMs = 7 * 24 * 60 * 60 * 1000;

    for (let offset = 1; offset <= 366 * Math.max(1, recurrence.interval); offset++) {
        const candidate = new Date(baseDate);
        candidate.setDate(candidate.getDate() + offset);

        if (!selectedDays.includes(String(candidate.getDay()))) {
            continue;
        }

        const weeksSinceAnchor = Math.round((startOfWeek(candidate) - anchorWeekStart) / oneWeekMs);
        if (weeksSinceAnchor % recurrence.interval === 0) {
            return candidate;
        }
    }

    const fallback = new Date(baseDate);
    fallback.setDate(fallback.getDate() + (recurrence.interval * 7));
    return fallback;
}

function getNextMonthlyOccurrence(baseDate, recurrence) {
    if (recurrence.monthlyMode === 'ordinalWeekday') {
        const targetMonth = resolveMonthOffset(baseDate, recurrence.interval);
        return getOrdinalWeekdayOccurrence(
            targetMonth.year,
            targetMonth.monthIndex,
            recurrence.ordinal || 'last',
            recurrence.weekday || String(baseDate.getDay())
        );
    }

    return getMonthlyDayOccurrence(baseDate, recurrence.interval, recurrence.dayOfMonth || baseDate.getDate());
}

function getNextYearlyOccurrence(baseDate, recurrence) {
    if (recurrence.yearlyMonth && recurrence.yearlyDay) {
        // Fixed date: find the year this copy belongs to (the fixed date
        // closest to its due date, so moving it earlier or later doesn't
        // matter), then go forward by the interval.
        const monthIndex = recurrence.yearlyMonth - 1;
        const fixedIn = year => new Date(year, monthIndex,
            Math.min(recurrence.yearlyDay, getDaysInMonth(year, monthIndex)));
        const baseYear = baseDate.getFullYear();
        let ownYear = baseYear;
        [baseYear - 1, baseYear + 1].forEach(year => {
            if (Math.abs(fixedIn(year) - baseDate) < Math.abs(fixedIn(ownYear) - baseDate)) ownYear = year;
        });
        return fixedIn(ownYear + recurrence.interval);
    }
    const targetYear = baseDate.getFullYear() + recurrence.interval;
    const monthIndex = baseDate.getMonth();
    const day = Math.min(baseDate.getDate(), getDaysInMonth(targetYear, monthIndex));
    return new Date(targetYear, monthIndex, day);
}

function calculateNextRecurrenceDate(task, recurrenceValue) {
    const recurrence = normalizeRecurrence(recurrenceValue, task);
    if (!recurrence.enabled) return null;

    const baseDate = getBaseTaskDate(task);

    switch (recurrence.unit) {
        case 'day': {
            const nextDate = new Date(baseDate);
            nextDate.setDate(nextDate.getDate() + recurrence.interval);
            return nextDate;
        }
        case 'week':
            return getNextWeeklyOccurrence(baseDate, recurrence);
        case 'month':
            return getNextMonthlyOccurrence(baseDate, recurrence);
        case 'year':
            return getNextYearlyOccurrence(baseDate, recurrence);
        default:
            return null;
    }
}

// --- ONE TAB AT A TIME ---
// Stoa saves its whole record on every change, so two open tabs would overwrite
// each other's edits. The tabs talk over a BroadcastChannel: a tab that finds
// another already open pauses itself (no saving, no Stru events) and says so.
// "Use this tab instead" reloads it with fresh data and pauses the others.

const STOA_TAB_CHANNEL = 'stoa-tabs';
const STOA_TAKEOVER_FLAG = 'stoa:takeover';
const stoaTabId = Math.random().toString(36).slice(2);
let stoaTabPaused = false;
let stoaTabChannel = null;

function pauseStoaTab(reason) {
    if (stoaTabPaused) return;
    stoaTabPaused = true;
    flushNoteSaveSilently();
    const overlay = document.createElement('div');
    overlay.id = 'tab-paused-overlay';
    overlay.className = 'tab-paused-overlay';
    overlay.innerHTML = `
        <div class="tab-paused-card" role="alertdialog" aria-labelledby="tab-paused-title">
            <i class="fa-solid fa-clone tab-paused-icon"></i>
            <h3 id="tab-paused-title">${reason === 'takeover' ? 'Stoa is now open in another tab' : 'Stoa is already open in another tab'}</h3>
            <p>To keep your changes safe, this tab is paused and won't save anything. Use the other tab, or switch to this one.</p>
            <button class="btn-primary" id="tab-paused-use-btn">Use this tab instead</button>
        </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#tab-paused-use-btn').addEventListener('click', () => {
        try { sessionStorage.setItem(STOA_TAKEOVER_FLAG, '1'); } catch {}
        location.reload();
    });
}

// A paused tab must not save, so drop any pending note autosave instead of flushing it.
function flushNoteSaveSilently() {
    clearTimeout(noteSaveTimer);
}

function setupSingleTabGuard() {
    if (typeof BroadcastChannel === 'undefined') return;
    stoaTabChannel = new BroadcastChannel(STOA_TAB_CHANNEL);
    stoaTabChannel.onmessage = (event) => {
        const msg = event.data || {};
        if (msg.id === stoaTabId) return;
        if (msg.type === 'hello' && !stoaTabPaused) {
            stoaTabChannel.postMessage({ type: 'here', id: stoaTabId });
        } else if (msg.type === 'here') {
            pauseStoaTab('already-open');
        } else if (msg.type === 'takeover') {
            pauseStoaTab('takeover');
        }
    };

    let tookOver = false;
    try {
        tookOver = sessionStorage.getItem(STOA_TAKEOVER_FLAG) === '1';
        sessionStorage.removeItem(STOA_TAKEOVER_FLAG);
    } catch {}
    stoaTabChannel.postMessage({ type: tookOver ? 'takeover' : 'hello', id: stoaTabId });
}

// --- BOOTSTRAP ---

document.addEventListener('DOMContentLoaded', async () => {
    setupSingleTabGuard();
    await loadData();
    updateOverdueBadge();
    renderSidebarDate();
    setupSidebarResize();
    // Start on the Dashboard by default like ClickUp
    showDashboard();
    setupEventListeners();
    // Process any task completions queued by Stru (runs after UI is fully ready)
    await checkStruEventsOnReturn();
    // ...and again whenever the user comes back to this tab, so changes made
    // in Stru show up without a reload.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkStruEventsOnReturn();
    });
    window.addEventListener('focus', checkStruEventsOnReturn);
});

const STRU_EVENTS_RECHECK_MS = 5000;
let struEventsCheckRunning = false;
let lastStruEventsCheck = 0;

async function checkStruEventsOnReturn() {
    // Shared by startup and tab-return. visibilitychange and focus usually
    // fire together; run once, not twice, and never two checks at a time.
    if (struEventsCheckRunning || Date.now() - lastStruEventsCheck < STRU_EVENTS_RECHECK_MS) return;
    struEventsCheckRunning = true;
    lastStruEventsCheck = Date.now();
    try {
        await processStruEvents();
    } finally {
        struEventsCheckRunning = false;
    }
    if (applyCarryOver()) refreshView();
}

// --- CARRY OVER & SHOW ALL WEEK ---
// carryOver: an unfinished task whose date has passed moves to today instead of
//   going overdue. carriedFrom keeps the date it first slipped from, carriedTo
//   the date it was last moved to; if the date was changed by hand since,
//   carriedTo no longer matches and the next carry starts fresh.
// showUntilDue: the task also shows in the Day tab on each of the
//   SHOW_UNTIL_DUE_DAYS days before its due date (a week-long task due Sunday
//   shows from Monday), without being overdue.
const SHOW_UNTIL_DUE_DAYS = 6;
let lastCarryOverDay = '';

function getTodayString() {
    return formatDateInputValue(new Date());
}

function applyCarryOver() {
    if (typeof stoaTabPaused !== 'undefined' && stoaTabPaused) return 0;
    const today = getTodayString();
    lastCarryOverDay = today;
    let changed = 0;
    for (const task of appData.tasks) {
        if (!task.carryOver || task.status === 'Done' || !task.dueDate || task.dueDate >= today) continue;
        if (task.carriedTo !== task.dueDate || !task.carriedFrom) task.carriedFrom = task.dueDate;
        task.dueDate = today;
        task.carriedTo = today;
        changed++;
    }
    if (changed) {
        console.log(`[Stoa] Carried ${changed} unfinished task${changed === 1 ? '' : 's'} over to today`);
        saveData();
    }
    return changed;
}

function isCarriedOver(task) {
    return !!(task.carryOver && task.carriedFrom && task.carriedTo === task.dueDate && task.status !== 'Done');
}

function isShowingUntilDue(task, todayStr) {
    if (!task.showUntilDue || !task.dueDate || task.status === 'Done' || task.dueDate <= todayStr) return false;
    const first = new Date(task.dueDate + 'T00:00:00');
    first.setDate(first.getDate() - SHOW_UNTIL_DUE_DAYS);
    return todayStr >= formatDateInputValue(first);
}

// If Stoa stays open past midnight, carry tasks over and redraw the new day.
setInterval(() => {
    if (!lastCarryOverDay || getTodayString() === lastCarryOverDay) return;
    applyCarryOver();
    refreshView();
}, 10 * 60 * 1000);

function renderSidebarDate() {
    const dateEl = document.getElementById('sidebar-today-date');
    if (!dateEl) return;

    const today = new Date();
    dateEl.textContent = today.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric'
    });
}

function clampSidebarWidth(width) {
    return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width));
}

function applySidebarWidth(width) {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    sidebar.style.width = `${clampSidebarWidth(width)}px`;
}

function loadSavedSidebarWidth() {
    try {
        const savedWidth = Number.parseInt(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY), 10);
        if (!Number.isNaN(savedWidth)) {
            applySidebarWidth(savedWidth);
        }
    } catch (error) {
        console.warn('Unable to load sidebar width.', error);
    }
}

function saveSidebarWidth(width) {
    try {
        localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)));
    } catch (error) {
        console.warn('Unable to save sidebar width.', error);
    }
}

function setupSidebarResize() {
    const handle = document.getElementById('sidebar-resize-handle');
    const sidebar = document.querySelector('.sidebar');
    if (!handle || !sidebar) return;

    loadSavedSidebarWidth();

    handle.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        document.body.classList.add('sidebar-resizing');
        handle.setPointerCapture?.(event.pointerId);

        const resizeSidebar = (moveEvent) => {
            const nextWidth = clampSidebarWidth(moveEvent.clientX);
            sidebar.style.width = `${nextWidth}px`;
        };

        const stopResizing = (upEvent) => {
            const width = Math.round(sidebar.getBoundingClientRect().width);
            saveSidebarWidth(width);
            document.body.classList.remove('sidebar-resizing');
            handle.releasePointerCapture?.(upEvent.pointerId);
            window.removeEventListener('pointermove', resizeSidebar);
            window.removeEventListener('pointerup', stopResizing);
            window.removeEventListener('pointercancel', stopResizing);
        };

        window.addEventListener('pointermove', resizeSidebar);
        window.addEventListener('pointerup', stopResizing);
        window.addEventListener('pointercancel', stopResizing);
    });
}

function setupEventListeners() {
    // Home scope shortcuts: 1 = All, 2 = Personal, 3 = CBF.
    document.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
        const scope = { '1': 'all', '2': 'personal', '3': 'cbf' }[e.key];
        if (!scope) return;
        if (appData.activeListId !== 'dashboard' || activeDashboardTab === 'notes') return;
        const target = e.target;
        if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
        if (document.querySelector('.modal:not(.hidden), .modal-overlay:not(.hidden)')) return;
        e.preventDefault();
        setDashboardScope(scope);
    });

    document.getElementById('add-task-btn').addEventListener('click', addTask);
    document.getElementById('new-task-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') addTask();
    });

    document.getElementById('add-list-btn').addEventListener('click', async () => {
        const name = await showPromptModal({
            title: 'New List',
            message: 'Enter list name:',
            confirmText: 'Create',
            inputPlaceholder: 'List name'
        });
        if (name) createList(name);
    });
    document.getElementById('import-file-input').addEventListener('change', handleImportFile);

    document.getElementById('close-modal-btn').addEventListener('click', closeModal);
    document.getElementById('save-task-btn').addEventListener('click', saveTaskDetails);
    document.getElementById('task-modal').addEventListener('click', (e) => {
        if (e.target.id === 'task-modal') closeModal();
    });
    document.getElementById('close-recurrence-modal-btn').addEventListener('click', closeRecurrenceModal);
    document.getElementById('save-recurrence-btn').addEventListener('click', saveRecurrenceDetails);
    document.getElementById('recurrence-modal').addEventListener('click', (e) => {
        if (e.target.id === 'recurrence-modal') closeRecurrenceModal();
    });
    document.getElementById('modal-status').addEventListener('change', (e) => {
        if (e.target.value === 'Conservation') document.getElementById('modal-task-type').value = 'CBF';
    });
    document.getElementById('recurrence-enabled').addEventListener('change', syncRecurrenceEditorVisibility);
    document.getElementById('recurrence-unit').addEventListener('change', syncRecurrenceEditorVisibility);
    document.getElementById('recurrence-monthly-mode').addEventListener('change', syncRecurrenceEditorVisibility);
    document.getElementById('close-notes-modal-btn').addEventListener('click', closeNotesModal);
    document.getElementById('save-notes-btn').addEventListener('click', saveTaskNotes);
    document.getElementById('add-task-link-btn').addEventListener('click', () => openTaskLinkForm());
    document.getElementById('save-task-link-btn').addEventListener('click', saveDraftTaskLink);
    document.getElementById('cancel-task-link-btn').addEventListener('click', closeTaskLinkForm);
    document.getElementById('notes-modal').addEventListener('click', (e) => {
        if (e.target.id === 'notes-modal') closeNotesModal();
    });
    renderBulkFieldMenus();
    document.getElementById('close-checklist-modal-btn').addEventListener('click', closeChecklistModal);
    document.getElementById('add-checklist-items-btn').addEventListener('click', addChecklistItems);
    document.getElementById('save-checklist-btn').addEventListener('click', saveChecklistModal);
    document.getElementById('checklist-modal').addEventListener('click', (e) => {
        if (e.target.id === 'checklist-modal') closeChecklistModal();
    });
    document.getElementById('checklist-bulk-input').addEventListener('input', autoResizeChecklistInput);
    document.getElementById('app-dialog-confirm').addEventListener('click', confirmDialog);
    document.getElementById('app-dialog-cancel').addEventListener('click', cancelDialog);
    document.getElementById('app-dialog-modal').addEventListener('click', (e) => {
        if (e.target.id === 'app-dialog-modal' && activeDialogOptions?.showCancel) {
            cancelDialog();
        }
    });
    document.getElementById('app-dialog-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') confirmDialog();
    });
    document.addEventListener('click', handleModalDatePickerClickOutside);

    // Custom dropdowns for Status and Triaging
    document.addEventListener('click', handleDropdownClicks);
   
    // Custom dropdowns for right-click menu
    document.getElementById('rename-option').addEventListener('click', renameItem);
    document.getElementById('delete-option').addEventListener('click', deleteItem);
    document.getElementById('asana-link-option').addEventListener('click', () => {
        if (contextMenuTarget.type === 'list') openAsanaLinkModal(contextMenuTarget.id);
    });
    document.getElementById('close-asana-link-btn').addEventListener('click', closeAsanaLinkModal);
    document.getElementById('save-asana-link-btn').addEventListener('click', saveAsanaLink);
    document.getElementById('asana-project-select').addEventListener('change', syncAsanaSendExistingRow);
    document.getElementById('asana-link-modal').addEventListener('click', (e) => {
        if (e.target.id === 'asana-link-modal') closeAsanaLinkModal();
    });

    // Restoration of the Move logic
    document.getElementById('move-option').addEventListener('click', () => {
        if (contextMenuTarget.type === 'list') {
            moveListToFolder(contextMenuTarget.id);
        }
    });
}

function showAppDialog({
    title,
    message,
    confirmText = 'OK',
    cancelText = 'Cancel',
    showCancel = false,
    input = null
}) {
    const modal = document.getElementById('app-dialog-modal');
    const titleEl = document.getElementById('app-dialog-title');
    const messageEl = document.getElementById('app-dialog-message');
    const inputEl = document.getElementById('app-dialog-input');
    const confirmBtn = document.getElementById('app-dialog-confirm');
    const cancelBtn = document.getElementById('app-dialog-cancel');

    titleEl.textContent = title || 'Dialog';
    messageEl.textContent = message || '';
    confirmBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;
    cancelBtn.classList.toggle('hidden', !showCancel);

    if (input) {
        inputEl.classList.remove('hidden');
        inputEl.value = input.value || '';
        inputEl.placeholder = input.placeholder || '';
    } else {
        inputEl.classList.add('hidden');
        inputEl.value = '';
        inputEl.placeholder = '';
    }

    activeDialogOptions = { showCancel, hasInput: !!input };
    modal.classList.remove('hidden');

    if (input) {
        setTimeout(() => inputEl.focus(), 0);
    } else {
        setTimeout(() => confirmBtn.focus(), 0);
    }

    return new Promise(resolve => {
        pendingDialogResolver = resolve;
    });
}

function resolveDialog(result) {
    const modal = document.getElementById('app-dialog-modal');
    modal.classList.add('hidden');

    if (pendingDialogResolver) {
        pendingDialogResolver(result);
    }

    pendingDialogResolver = null;
    activeDialogOptions = null;
}

function confirmDialog() {
    if (!activeDialogOptions) return;

    if (activeDialogOptions.hasInput) {
        const value = document.getElementById('app-dialog-input').value.trim();
        resolveDialog(value === '' ? null : value);
        return;
    }

    resolveDialog(true);
}

function cancelDialog() {
    if (!activeDialogOptions) return;
    resolveDialog(activeDialogOptions.hasInput ? null : false);
}

function showAlertModal({ title, message, confirmText = 'OK' }) {
    return showAppDialog({ title, message, confirmText });
}

function showConfirmModal({ title, message, confirmText = 'Confirm', cancelText = 'Cancel' }) {
    return showAppDialog({ title, message, confirmText, cancelText, showCancel: true });
}

function showPromptModal({
    title,
    message,
    confirmText = 'Save',
    cancelText = 'Cancel',
    inputPlaceholder = '',
    initialValue = ''
}) {
    return showAppDialog({
        title,
        message,
        confirmText,
        cancelText,
        showCancel: true,
        input: {
            placeholder: inputPlaceholder,
            value: initialValue
        }
    });
}

function showPickerModal({ title, items, allowNone = false, noneLabel = 'None (standalone)' }) {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        overlay.style.zIndex = '2000';

        const noneHtml = allowNone
            ? `<div class="picker-option picker-none" data-id="__none__"><i class="fa-solid fa-xmark"></i><span>${noneLabel}</span></div>`
            : '';
        const itemsHtml = items.map(item =>
            `<div class="picker-option" data-id="${item.id}"><i class="fa-solid fa-${item.icon || 'list-ul'}"></i><span>${item.name}</span></div>`
        ).join('');

        overlay.innerHTML = `
            <div class="modal-content" style="min-width:300px;max-width:380px;">
                <div class="modal-header">
                    <h3 style="font-size:1.1rem;font-weight:600;">${title}</h3>
                </div>
                <div class="modal-body" style="padding:12px;display:flex;flex-direction:column;gap:6px;">
                    ${noneHtml}${itemsHtml}
                </div>
                <div class="modal-footer">
                    <button class="btn-secondary picker-cancel-btn">Cancel</button>
                </div>
            </div>`;

        document.body.appendChild(overlay);

        function close(result) {
            document.body.removeChild(overlay);
            resolve(result);
        }

        overlay.querySelectorAll('.picker-option').forEach(el => {
            el.addEventListener('click', () => close(el.dataset.id === '__none__' ? null : el.dataset.id));
        });
        overlay.querySelector('.picker-cancel-btn').addEventListener('click', () => close(undefined));
        overlay.addEventListener('click', e => { if (e.target === overlay) close(undefined); });
    });
}

// --- SMART DATE FORMATTING ---

// "Dec 24"
function formatShortDate(dateString) {
    const [year, month, day] = String(dateString || '').split('-').map(Number);
    if (!year || !month || !day) return dateString || '';
    return new Date(year, month - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDate(dateString) {
    if (!dateString) return '-';

    const [year, month, day] = dateString.split('-').map(Number);
    const targetDate = new Date(year, month - 1, day);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const diffTime = targetDate - today;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Tomorrow';
    if (diffDays === -1) return 'Yesterday';

    if (diffDays < -1 && diffDays >= -7) {
        return `${Math.abs(diffDays)} days ago`;
    }

    if (diffDays > 1 && diffDays <= 6) {
        return targetDate.toLocaleDateString('en-US', { weekday: 'long' });
    }

    return targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function getSearchQuery() {
    const input = document.getElementById('global-search');
    return input ? input.value.trim().toLowerCase() : '';
}

function matchesTaskSearch(task) {
    const query = getSearchQuery();
    if (!query) return true;
    return (task.text || '').toLowerCase().includes(query);
}

function getDefaultAppData() {
    return {
        folders: [],
        lists: [],
        activeListId: 'dashboard',
        tasks: [],
        notes: [],
        noteFolders: [],
        appliedEventIds: [],
        trash: []
    };
}

function isValidImportedData(data) {
    if (!data || typeof data !== 'object') return false;
    if (!Array.isArray(data.folders) || !Array.isArray(data.lists) || !Array.isArray(data.tasks)) {
        return false;
    }

    const foldersValid = data.folders.every(folder =>
        folder &&
        typeof folder === 'object' &&
        typeof folder.id === 'string' &&
        typeof folder.name === 'string'
    );

    const listsValid = data.lists.every(list =>
        list &&
        typeof list === 'object' &&
        typeof list.id === 'string' &&
        typeof list.name === 'string' &&
        ('folderId' in list ? (typeof list.folderId === 'string' || list.folderId === null) : true)
    );

    const tasksValid = data.tasks.every(task =>
        task &&
        typeof task === 'object' &&
        typeof task.id === 'string' &&
        typeof task.listId === 'string' &&
        typeof task.text === 'string' &&
        (!('taskType' in task) || typeof task.taskType === 'string') &&
        (!('checklist' in task) || (
            Array.isArray(task.checklist) &&
            task.checklist.every(item =>
                item &&
                typeof item === 'object' &&
                typeof item.id === 'string' &&
                typeof item.text === 'string' &&
                typeof item.done === 'boolean'
            )
        )) &&
        (!('isExpanded' in task) || typeof task.isExpanded === 'boolean') &&
        (!('subtasks' in task) || (
            Array.isArray(task.subtasks) &&
            task.subtasks.every(subtask =>
                subtask &&
                typeof subtask === 'object' &&
                typeof subtask.id === 'string' &&
                typeof subtask.text === 'string' &&
                typeof subtask.done === 'boolean'
            )
        )) &&
        (!('links' in task) || (
            Array.isArray(task.links) &&
            task.links.every(link =>
                link &&
                typeof link === 'object' &&
                typeof link.id === 'string' &&
                typeof link.title === 'string' &&
                typeof link.url === 'string'
            )
        ))
    );

    return foldersValid && listsValid && tasksValid;
}

function normalizeImportedData(data) {
    if (!isValidImportedData(data)) return null;

    const normalized = getDefaultAppData();
    normalized.folders = Array.isArray(data.folders) ? data.folders : [];
    normalized.lists = Array.isArray(data.lists) ? data.lists : [];
    normalized.tasks = Array.isArray(data.tasks)
        ? data.tasks.map(task => normalizeTask(task))
        : [];
    normalized.notes = Array.isArray(data.notes) ? data.notes : [];
    normalized.noteFolders = Array.isArray(data.noteFolders)
        ? data.noteFolders.filter(f => f && typeof f.id === 'string' && typeof f.name === 'string')
        : [];
    normalized.trash = Array.isArray(data.trash) ? data.trash : [];
    normalized.appliedEventIds = Array.isArray(data.appliedEventIds)
        ? data.appliedEventIds.filter(id => typeof id === 'string').slice(-APPLIED_EVENT_IDS_MAX)
        : [];

    if (data.activeListId === 'dashboard') {
        normalized.activeListId = 'dashboard';
    } else if (normalized.lists.some(list => list.id === data.activeListId)) {
        normalized.activeListId = data.activeListId;
    } else if (normalized.lists.length > 0) {
        normalized.activeListId = normalized.lists[0].id;
    }

    return normalized;
}

function exportData() {
    const exportPayload = {
        exportedAt: new Date().toISOString(),
        appData
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const date = new Date().toISOString().slice(0, 10);

    link.href = url;
    link.download = `stoa-backup-${date}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

function handleImportFile(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function (loadEvent) {
        try {
            const parsed = JSON.parse(loadEvent.target.result);
            const rawData = parsed.appData || parsed;
            const importedState = normalizeImportedData(rawData);

            if (!importedState) {
                await showAlertModal({
                    title: 'Import Failed',
                    message: 'Invalid backup file. Expected folders, lists, and tasks in the correct format.'
                });
                return;
            }

            const shouldImport = await showConfirmModal({
                title: 'Import Backup',
                message: 'Importing a backup will replace your current data. Continue?',
                confirmText: 'Import'
            });
            if (!shouldImport) {
                return;
            }

            appData = importedState;
            saveData();

            if (appData.activeListId === 'dashboard') {
                showDashboard();
            } else {
                const activeList = appData.lists.find(l => l.id === appData.activeListId);
                if (activeList) {
                    switchList(appData.activeListId);
                } else {
                    showDashboard();
                }
            }

            closeBackupsModal();
            await showAlertModal({
                title: 'Import Complete',
                message: 'Backup imported successfully.'
            });
        } catch (error) {
            await showAlertModal({
                title: 'Import Failed',
                message: 'Could not import that JSON file.'
            });
        } finally {
            event.target.value = '';
        }
    };

    reader.readAsText(file);
}

// --- sadhanas API sign-in ---
// The API only answers browsers signed in at https://api.sadhanas.app/auth
// (a year-long cookie for .sadhanas.app). Every API call goes through here so
// the cookie is always sent, and a "Sign in to sync" link appears if it's missing.
const SADHANAS_SIGN_IN_URL = 'https://api.sadhanas.app/auth';

function showSadhanasSignIn() {
    if (document.getElementById('sadhanas-signin-banner')) return;
    const banner = document.createElement('a');
    banner.id = 'sadhanas-signin-banner';
    banner.href = `${SADHANAS_SIGN_IN_URL}?return=${encodeURIComponent(location.href)}`;
    banner.textContent = 'Not syncing: sign in to sync your data →';
    banner.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;' +
        'background:#2a2e34;color:#fff;padding:10px 18px;border-radius:999px;font:600 14px system-ui,sans-serif;' +
        'text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,.25)';
    document.body.appendChild(banner);
}

async function sadhanasApiFetch(url, options = {}) {
    const response = await fetch(url, { ...options, credentials: 'include' });
    if (response.status === 401) showSadhanasSignIn();
    return response;
}

function getCloudStorageUrl(key) {
    const baseUrl = CLOUD_STORAGE_API_URL.replace(/\/$/, '');
    return `${baseUrl}/${encodeURIComponent(key)}`;
}

function extractStoredAppData(payload) {
    let extracted = payload;

    if (extracted && typeof extracted === 'object') {
        if ('appData' in extracted) extracted = extracted.appData;
        else if ('value' in extracted) extracted = extracted.value;
        else if ('data' in extracted) extracted = extracted.data;
    }

    if (typeof extracted === 'string') {
        try {
            return JSON.parse(extracted);
        } catch (error) {
            return extracted;
        }
    }

    return extracted;
}

function normalizeStoredAppData(payload) {
    return normalizeImportedData(extractStoredAppData(payload));
}

function loadFromLocalBackup() {
    try {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (!saved) return null;
        return JSON.parse(saved);
    } catch (error) {
        console.warn('Unable to parse local backup data.', error);
        return null;
    }
}

async function loadFromCloud(key) {
    const url = getCloudStorageUrl(key);

    try {
        const response = await sadhanasApiFetch(url, {
            method: 'GET',
            headers: {
                Accept: 'application/json'
            }
        });

        if (!response.ok) return null;

        const responseText = await response.text();
        if (!responseText) return null;

        return JSON.parse(responseText);
    } catch (error) {
        console.warn(`Cloud load failed for ${url}.`, error);
    }

    return null;
}

async function saveToCloud(key, data) {
    const url = getCloudStorageUrl(key);

    try {
        const response = await sadhanasApiFetch(url, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify(data)
        });

        if (response.ok) {
            return true;
        }
    } catch (error) {
        console.warn(`Cloud save failed for ${url}.`, error);
    }

    return false;
}

async function loadAppData() {
    const cloudPayload = await loadFromCloud(APP_STORAGE_KEY);
    const cloudData = normalizeStoredAppData(cloudPayload);
    if (cloudData) {
        // Mirror to localStorage so other apps on the same origin (e.g. Stru)
        // can read the latest data without waiting for a save event.
        try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cloudData)); } catch {}
        return cloudData;
    }

    const localPayload = loadFromLocalBackup();
    const localData = normalizeStoredAppData(localPayload);
    if (localData) {
        return localData;
    }

    return getDefaultAppData();
}

async function saveAppData(data) {
    if (stoaTabPaused) return;
    try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
        console.warn('Unable to write local backup data.', error);
    }

    await saveToCloud(APP_STORAGE_KEY, data);
}

// --- LIST + TASK CREATION / UPDATES ---

async function createList(name) {
    let folderId = null;
    
    // If you have folders, ask if the user wants to put the list in one
    if (appData.folders && appData.folders.length > 0) {
        const folderNames = appData.folders.map((f, i) => `${i + 1}. ${f.name}`).join('\n');
        const choice = await showPromptModal({
            title: 'Assign Folder',
            message: `Put in a folder? Enter a number or leave blank for none.\n\n${folderNames}`,
            confirmText: 'Continue',
            inputPlaceholder: 'Folder number'
        });
        if (choice && appData.folders[parseInt(choice) - 1]) {
            folderId = appData.folders[parseInt(choice) - 1].id;
        }
    }

    const newList = { 
        id: Date.now().toString(), 
        name: name,
        folderId: folderId 
    };
    
    appData.lists.push(newList);
    appData.activeListId = newList.id;
    saveData();
    renderLists();
    refreshView();
}

function addTask() {
    const input = document.getElementById('new-task-input');
    const text = input.value.trim();
    if (text === '') return;

    const newTask = {
        id: Date.now().toString(),
        listId: appData.activeListId,
        text: text,
        status: 'Active',
        priority: '',
        taskType: '',
        timeEstimate: '',
        dueDate: '',
        description: '',
        links: [],
        checklist: [],
        createdAt: new Date().toISOString(),
        subtasks: [],
        isExpanded: false,
        recurrence: createDefaultRecurrence()
    };

    appData.tasks.push(normalizeTask(newTask));
    saveData();
    refreshView();
    input.value = '';
}

function toggleTaskComplete(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task) return;

    task.recurrence = normalizeRecurrence(task.recurrence, task);
    const wasDone = task.status === 'Done';
    const previousStatus = task.status;
    task.status = wasDone ? 'Active' : 'Done';

    if (!wasDone && task.status === 'Done' && task.recurrence.enabled && task.recurrence.createOnComplete) {
        const nextDate = calculateNextRecurrenceDate(task, task.recurrence);

        if (nextDate) {
            const nextTask = normalizeTask({
                ...task,
                id: Date.now().toString() + Math.random(),
                status: task.recurrence.updateStatusTo || previousStatus || 'Active',
                dueDate: formatDateInputValue(nextDate),
                createdAt: new Date().toISOString(),
                checklist: Array.isArray(task.checklist)
                    ? task.checklist.map(item => ({ ...item, done: false }))
                    : [],
                subtasks: Array.isArray(task.subtasks)
                    ? task.subtasks.map(subtask => ({ ...subtask, done: false }))
                    : [],
                isExpanded: false,
                carriedFrom: undefined,
                carriedTo: undefined,
                // A linked task's next copy becomes a new Asana task (see the Asana sync).
                asanaGid: undefined,
                recurrence: task.recurrence.recurForever
                    ? cloneRecurrence(task.recurrence)
                    : createDefaultRecurrence()
            });

            applyStatusTypeRule(nextTask, previousStatus);
            appData.tasks.push(nextTask);
        }
    }

    saveData();
    refreshView();
    updateOverdueBadge();
}


// A task that moves to the Conservation status becomes a CBF task. Only on the
// move itself, so a Conservation task can still be given another type after.
function applyStatusTypeRule(task, previousStatus) {
    if (task.status === 'Conservation' && previousStatus !== 'Conservation') task.taskType = 'CBF';
}

function updateTaskProperty(taskId, property, value) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (task) {
        const previousStatus = task.status;
        task[property] = value;
        if (property === 'status') applyStatusTypeRule(task, previousStatus);
        saveData();
        refreshView();
    }
}

function toggleTaskExpanded(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task) return;

    task.isExpanded = !task.isExpanded;
    saveData();
    refreshView();
}

async function addSubtask(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task) return;

    const text = await showPromptModal({
        title: 'New Subtask',
        message: 'Enter subtask:',
        confirmText: 'Add',
        inputPlaceholder: 'Subtask name'
    });
    if (!text) return;

    if (!Array.isArray(task.subtasks)) {
        task.subtasks = [];
    }

    task.subtasks.push({
        id: Date.now().toString() + Math.random(),
        text: text.trim(),
        done: false
    });
    task.isExpanded = true;

    saveData();
    refreshView();
}

function toggleSubtaskDone(taskId, subtaskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task || !Array.isArray(task.subtasks)) return;

    const subtask = task.subtasks.find(st => st.id === subtaskId);
    if (!subtask) return;

    subtask.done = !subtask.done;
    saveData();
    refreshView();
}

async function editSubtask(taskId, subtaskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task || !Array.isArray(task.subtasks)) return;

    const subtask = task.subtasks.find(st => st.id === subtaskId);
    if (!subtask) return;

    const newText = await showPromptModal({
        title: 'Edit Subtask',
        message: 'Update subtask text:',
        confirmText: 'Save',
        inputPlaceholder: 'Subtask name',
        initialValue: subtask.text
    });

    if (!newText) return;

    subtask.text = newText;
    saveData();
    refreshView();
}

function deleteSubtask(taskId, subtaskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task || !Array.isArray(task.subtasks)) return;

    task.subtasks = task.subtasks.filter(st => st.id !== subtaskId);
    if (task.subtasks.length === 0) {
        task.isExpanded = false;
    }
    saveData();
    refreshView();
}

// --- DATE EDITING ---

function editDate(taskId) {
    currentInlineDateTaskId = taskId;
    openSharedDatePicker('inline', `date-container-${taskId}`);
}

// --- MODAL LOGIC ---

function getActiveDatePickerValue() {
    if (activeDatePickerContext === 'modal') {
        return document.getElementById('modal-duedate')?.value || '';
    }
    if (activeDatePickerContext === 'inline' && currentInlineDateTaskId) {
        const task = appData.tasks.find(t => t.id === currentInlineDateTaskId);
        return task?.dueDate || '';
    }
    return '';
}

function getActiveDatePickerRecurringTask() {
    if (activeDatePickerContext === 'modal' && currentEditingTaskId) {
        const task = appData.tasks.find(t => t.id === currentEditingTaskId);
        if (!task) return null;

        return {
            ...task,
            dueDate: document.getElementById('modal-duedate')?.value || task.dueDate || '',
            recurrence: cloneRecurrence(recurrenceDraft)
        };
    }

    if (activeDatePickerContext === 'inline' && currentInlineDateTaskId) {
        return appData.tasks.find(t => t.id === currentInlineDateTaskId) || null;
    }

    return null;
}

function getRecurringHighlightDatesForMonth(task, monthDate) {
    if (!task || !isRecurringTask(task)) return new Set();

    const highlightedDates = new Set();
    const recurrence = normalizeRecurrence(task.recurrence, task);
    const monthStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
    const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);
    monthEnd.setHours(0, 0, 0, 0);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let occurrence = getBaseTaskDate(task, task.dueDate);
    occurrence.setHours(0, 0, 0, 0);

    for (let i = 0; i < 240 && occurrence <= monthEnd; i++) {
        if (occurrence > today && occurrence >= monthStart && occurrence <= monthEnd) {
            highlightedDates.add(formatDateInputValue(occurrence));
        }

        const nextOccurrence = calculateNextRecurrenceDate(
            {
                ...task,
                dueDate: formatDateInputValue(occurrence),
                recurrence
            },
            recurrence
        );

        if (!nextOccurrence) break;

        const normalizedNext = new Date(
            nextOccurrence.getFullYear(),
            nextOccurrence.getMonth(),
            nextOccurrence.getDate()
        );

        if (normalizedNext.getTime() <= occurrence.getTime()) break;
        occurrence = normalizedNext;
    }

    return highlightedDates;
}

function getModalDatePickerBaseDate() {
    const selectedDate = parseDateString(getActiveDatePickerValue());
    const baseDate = selectedDate || new Date();
    return new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
}

function formatModalDateLabel(dateString) {
    if (!dateString) return 'No due date';
    const parsed = parseDateString(dateString);
    if (!parsed) return 'No due date';

    return parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    });
}

function syncModalDateTrigger() {
    const labelEl = document.getElementById('modal-date-trigger-label');
    const input = document.getElementById('modal-duedate');
    if (!labelEl || !input) return;
    labelEl.textContent = formatModalDateLabel(input.value);
}

function renderModalDatePicker() {
    const panel = document.getElementById('shared-date-picker');
    const grid = document.getElementById('modal-date-grid');
    const monthLabel = document.getElementById('modal-date-month-label');
    const clearBtn = document.getElementById('modal-date-clear-btn');
    if (!panel || !grid || !monthLabel || !clearBtn) return;

    if (!currentModalDatePickerMonth) {
        currentModalDatePickerMonth = getModalDatePickerBaseDate();
    }

    const monthDate = new Date(currentModalDatePickerMonth.getFullYear(), currentModalDatePickerMonth.getMonth(), 1);
    monthLabel.textContent = monthDate.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric'
    });

    const firstDayOfMonth = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
    const mondayOffset = (firstDayOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(firstDayOfMonth);
    gridStart.setDate(firstDayOfMonth.getDate() - mondayOffset);

    const selectedDate = getActiveDatePickerValue();
    const recurringHighlightDates = getRecurringHighlightDatesForMonth(getActiveDatePickerRecurringTask(), monthDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const cells = [];
    for (let i = 0; i < 42; i++) {
        const cellDate = new Date(gridStart);
        cellDate.setDate(gridStart.getDate() + i);
        const cellValue = formatDateInputValue(cellDate);
        const isSelected = cellValue === selectedDate;
        const isOutsideMonth = cellDate.getMonth() !== monthDate.getMonth();
        const isToday = cellDate.getTime() === today.getTime();
        const isRecurringFuture = recurringHighlightDates.has(cellValue);

        cells.push(`
            <button type="button"
                    class="modal-date-cell ${isSelected ? 'selected' : ''} ${isOutsideMonth ? 'outside-month' : ''} ${isToday ? 'today' : ''} ${isRecurringFuture ? 'recurring-future' : ''}"
                    onclick="selectModalDate('${cellValue}')">
                ${cellDate.getDate()}
            </button>
        `);
    }

    grid.innerHTML = cells.join('');
    clearBtn.classList.toggle('hidden', activeDatePickerContext !== 'modal');
}

function positionSharedDatePicker() {
    const panel = document.getElementById('shared-date-picker');
    const anchor = activeDatePickerAnchorId ? document.getElementById(activeDatePickerAnchorId) : null;
    if (!panel || !anchor) return;

    const rect = anchor.getBoundingClientRect();
    const panelWidth = Math.max(Math.min(rect.width, 360), 320);
    const panelHeight = 330;
    const spacing = 8;
    const openAbove = rect.bottom + spacing + panelHeight > window.innerHeight && rect.top - spacing - panelHeight > 0;
    const top = openAbove ? rect.top - panelHeight - spacing : rect.bottom + spacing;
    const preferredLeft = rect.right - panelWidth;
    const left = Math.min(
        Math.max(spacing, preferredLeft),
        window.innerWidth - panelWidth - spacing
    );

    panel.style.top = `${Math.max(spacing, top)}px`;
    panel.style.left = `${left}px`;
    panel.style.width = `${panelWidth}px`;
}

function openSharedDatePicker(context, anchorId) {
    const panel = document.getElementById('shared-date-picker');
    if (!panel) return;

    activeDatePickerContext = context;
    activeDatePickerAnchorId = anchorId;

    currentModalDatePickerMonth = getModalDatePickerBaseDate();
    renderModalDatePicker();
    positionSharedDatePicker();
    panel.classList.remove('hidden');
}

function closeModalDatePicker() {
    const panel = document.getElementById('shared-date-picker');
    if (!panel) return;

    panel.classList.add('hidden');
    activeDatePickerContext = null;
    activeDatePickerAnchorId = null;
    currentInlineDateTaskId = null;
}

function toggleModalDatePicker() {
    const panel = document.getElementById('shared-date-picker');
    if (!panel) return;

    if (panel.classList.contains('hidden') || activeDatePickerContext !== 'modal') {
        openSharedDatePicker('modal', 'modal-date-trigger');
    } else {
        closeModalDatePicker();
    }
}

function changeModalDateMonth(offset) {
    if (!currentModalDatePickerMonth) {
        currentModalDatePickerMonth = getModalDatePickerBaseDate();
    }

    currentModalDatePickerMonth = new Date(
        currentModalDatePickerMonth.getFullYear(),
        currentModalDatePickerMonth.getMonth() + offset,
        1
    );
    renderModalDatePicker();
}

function setModalDateValue(dateString) {
    const input = document.getElementById('modal-duedate');
    if (!input) return;

    input.value = dateString;
    syncModalDateTrigger();
    updateRecurrenceSummaryUI();
}

function selectModalDate(dateString) {
    if (activeDatePickerContext === 'bulk') {
        bulkApplySelectedDate(dateString);
        return;
    }

    if (activeDatePickerContext === 'inline' && currentInlineDateTaskId) {
        updateTaskProperty(currentInlineDateTaskId, 'dueDate', dateString);
        closeModalDatePicker();
        return;
    }

    setModalDateValue(dateString);
    closeModalDatePicker();
}

function clearModalDate() {
    if (activeDatePickerContext === 'inline' && currentInlineDateTaskId) {
        updateTaskProperty(currentInlineDateTaskId, 'dueDate', '');
        closeModalDatePicker();
        return;
    }

    if (activeDatePickerContext !== 'modal') {
        closeModalDatePicker();
        return;
    }

    setModalDateValue('');
    closeModalDatePicker();
}

function handleModalDatePickerClickOutside(event) {
    const sharedPicker = event.target.closest('#shared-date-picker');
    const modalTrigger = event.target.closest('#modal-date-trigger');
    const bulkTrigger = event.target.closest('#bulk-date-trigger');
    const inlineDateTrigger = event.target.closest('[id^="date-container-"]');
    if (sharedPicker || modalTrigger || bulkTrigger || inlineDateTrigger) return;

    closeModalDatePicker();
}

function openModal(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task) return;

    currentEditingTaskId = taskId;
    task.recurrence = normalizeRecurrence(task.recurrence, task);
    recurrenceDraft = cloneRecurrence(task.recurrence);
    
    // Load standard fields
    document.getElementById('modal-status').value = task.status;
    document.getElementById('modal-priority').value = task.priority || '';
    document.getElementById('modal-task-type').value = task.taskType || '';
    document.getElementById('modal-time').value = task.timeEstimate || '';
    document.getElementById('modal-duedate').value = task.dueDate || '';
    document.getElementById('modal-carry-over').checked = !!task.carryOver;
    document.getElementById('modal-show-until-due').checked = !!task.showUntilDue;
    syncModalDateTrigger();
    currentModalDatePickerMonth = getModalDatePickerBaseDate();
    updateRecurrenceSummaryUI();
    
    document.getElementById('task-modal').classList.remove('hidden');
}

function closeModal() {
    document.getElementById('task-modal').classList.add('hidden');
    closeModalDatePicker();
    closeRecurrenceModal();
    currentEditingTaskId = null;
}

function saveTaskDetails() {
    if (!currentEditingTaskId) return;

    const task = appData.tasks.find(t => t.id === currentEditingTaskId);
    if (task) {
        task.status = document.getElementById('modal-status').value;
        task.priority = document.getElementById('modal-priority').value;
        task.taskType = normalizeTaskType(document.getElementById('modal-task-type').value);
        task.timeEstimate = document.getElementById('modal-time').value;
        task.dueDate = document.getElementById('modal-duedate').value;
        task.recurrence = cloneRecurrence(recurrenceDraft);
        task.carryOver = document.getElementById('modal-carry-over').checked;
        task.showUntilDue = document.getElementById('modal-show-until-due').checked;

        applyCarryOver();
        saveData();
        refreshView();
        closeModal();
        updateOverdueBadge();
    }
}

// Quick repeat choices in the edit window, worked out from the due date.
function getRecurrencePresets(baseDate) {
    const weekday = String(baseDate.getDay());
    return {
        day: { unit: 'day', label: 'Every day' },
        week: { unit: 'week', recurringDays: [weekday], label: `Every week on ${RECURRENCE_WEEKDAY_LONG[weekday]}` },
        month: { unit: 'month', monthlyMode: 'dayOfMonth', dayOfMonth: baseDate.getDate(), label: `Every month on day ${baseDate.getDate()}` },
        year: {
            unit: 'year', yearlyMonth: baseDate.getMonth() + 1, yearlyDay: baseDate.getDate(),
            label: `Every year on ${baseDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
        }
    };
}

function getModalRecurrenceBase() {
    const task = appData.tasks.find(t => t.id === currentEditingTaskId) || null;
    const dueDate = document.getElementById('modal-duedate')?.value || task?.dueDate || '';
    return { task, dueDate, baseDate: getBaseTaskDate(task, dueDate) };
}

function matchRecurrencePreset(recurrence, baseDate) {
    if (!recurrence.enabled) return 'none';
    if (recurrence.interval !== 1) return null;
    if (recurrence.unit === 'day') return 'day';
    if (recurrence.unit === 'week') {
        return recurrence.recurringDays.length === 1 && recurrence.recurringDays[0] === String(baseDate.getDay()) ? 'week' : null;
    }
    if (recurrence.unit === 'month') {
        return recurrence.monthlyMode === 'dayOfMonth' && (recurrence.dayOfMonth || baseDate.getDate()) === baseDate.getDate() ? 'month' : null;
    }
    if (recurrence.unit === 'year') {
        if (!recurrence.yearlyMonth) return 'year';
        return recurrence.yearlyMonth === baseDate.getMonth() + 1 && recurrence.yearlyDay === baseDate.getDate() ? 'year' : null;
    }
    return null;
}

function updateRecurrenceSummaryUI() {
    const select = document.getElementById('modal-recurrence-preset');
    if (!select) return;

    const { task, dueDate, baseDate } = getModalRecurrenceBase();
    const recurrence = normalizeRecurrence(recurrenceDraft, { dueDate });
    const presets = getRecurrencePresets(baseDate);
    const current = matchRecurrencePreset(recurrence, baseDate);

    const options = [['none', "Doesn't repeat"]];
    Object.entries(presets).forEach(([key, preset]) => options.push([key, preset.label]));
    if (!current) options.push(['current', getRecurrenceSummary(recurrence, dueDate, task)]);
    options.push(['custom', 'Custom…']);

    select.innerHTML = options
        .map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`)
        .join('');
    select.value = current || 'current';
}

function applyRecurrencePreset(value) {
    if (value === 'custom') {
        updateRecurrenceSummaryUI();
        openRecurrenceModal();
        return;
    }
    if (value === 'current') return;

    const { dueDate, baseDate } = getModalRecurrenceBase();
    const previous = normalizeRecurrence(recurrenceDraft, { dueDate });
    if (value === 'none') {
        recurrenceDraft = { ...previous, enabled: false };
    } else {
        const { label, ...preset } = getRecurrencePresets(baseDate)[value];
        recurrenceDraft = normalizeRecurrence(createDefaultRecurrence({
            enabled: true,
            interval: 1,
            createOnComplete: previous.createOnComplete,
            recurForever: previous.recurForever,
            updateStatusTo: previous.updateStatusTo,
            ...preset
        }), { dueDate });
    }
    updateRecurrenceSummaryUI();
}

function populateRecurrenceForm(recurrenceValue) {
    const recurrence = normalizeRecurrence(recurrenceValue);

    document.getElementById('recurrence-enabled').checked = recurrence.enabled;
    document.getElementById('recurrence-interval').value = recurrence.interval;
    document.getElementById('recurrence-unit').value = recurrence.unit;
    document.getElementById('recurrence-monthly-mode').value = recurrence.monthlyMode;
    document.getElementById('recurrence-ordinal').value = recurrence.ordinal || '1';
    document.getElementById('recurrence-weekday').value = recurrence.weekday || '1';
    const yearlyBase = getModalRecurrenceBase().baseDate;
    document.getElementById('recurrence-day-of-month').value = recurrence.dayOfMonth || yearlyBase.getDate();
    document.getElementById('recurrence-yearly-month').value = String(recurrence.yearlyMonth || (yearlyBase.getMonth() + 1));
    document.getElementById('recurrence-yearly-day').value = recurrence.yearlyDay || yearlyBase.getDate();
    document.getElementById('recurrence-create-on-complete').checked = recurrence.createOnComplete;
    document.getElementById('recurrence-recur-forever').checked = recurrence.recurForever;
    document.getElementById('recurrence-update-status').value = recurrence.updateStatusTo || '';

    document.querySelectorAll('.recurrence-day-pill').forEach(pill => {
        pill.classList.toggle('selected', recurrence.recurringDays.includes(pill.dataset.day));
    });

    syncRecurrenceEditorVisibility();
}

function collectRecurrenceForm() {
    const enabled = document.getElementById('recurrence-enabled').checked;
    const task = appData.tasks.find(t => t.id === currentEditingTaskId) || null;
    const dueDate = document.getElementById('modal-duedate')?.value || task?.dueDate || '';
    const baseDate = getBaseTaskDate(task, dueDate);
    const unit = document.getElementById('recurrence-unit').value;
    const monthlyMode = document.getElementById('recurrence-monthly-mode').value;
    const selectedDays = sortRecurringDays(
        Array.from(document.querySelectorAll('.recurrence-day-pill.selected')).map(pill => pill.dataset.day)
    );

    return normalizeRecurrence(createDefaultRecurrence({
        enabled,
        unit,
        interval: clampInteger(document.getElementById('recurrence-interval').value, 1, 1),
        recurringDays: selectedDays,
        monthlyMode,
        dayOfMonth: clampInteger(document.getElementById('recurrence-day-of-month').value, baseDate.getDate(), 1, 31),
        ordinal: document.getElementById('recurrence-ordinal').value,
        weekday: document.getElementById('recurrence-weekday').value,
        yearlyMonth: clampInteger(document.getElementById('recurrence-yearly-month').value, baseDate.getMonth() + 1, 1, 12),
        yearlyDay: clampInteger(document.getElementById('recurrence-yearly-day').value, baseDate.getDate(), 1, 31),
        createOnComplete: document.getElementById('recurrence-create-on-complete').checked,
        recurForever: document.getElementById('recurrence-recur-forever').checked,
        updateStatusTo: document.getElementById('recurrence-update-status').value || null
    }), { dueDate });
}

function syncRecurrenceEditorVisibility() {
    const enabled = document.getElementById('recurrence-enabled').checked;
    const unit = document.getElementById('recurrence-unit').value;
    const monthlyMode = document.getElementById('recurrence-monthly-mode').value;

    document.getElementById('recurrence-settings').classList.toggle('hidden', !enabled);
    document.getElementById('recurrence-weekly-section').classList.toggle('hidden', !enabled || unit !== 'week');
    document.getElementById('recurrence-monthly-section').classList.toggle('hidden', !enabled || unit !== 'month');
    document.getElementById('recurrence-yearly-section').classList.toggle('hidden', !enabled || unit !== 'year');
    document.getElementById('recurrence-day-of-month-row').classList.toggle('hidden', !enabled || unit !== 'month' || monthlyMode !== 'dayOfMonth');
    document.getElementById('recurrence-ordinal-row').classList.toggle('hidden', !enabled || unit !== 'month' || monthlyMode !== 'ordinalWeekday');
}

function openRecurrenceModal() {
    if (!currentEditingTaskId) return;

    // Opening the full window means you want a repeat, so the switch starts on.
    const draft = normalizeRecurrence(recurrenceDraft);
    populateRecurrenceForm(draft.enabled ? draft : { ...draft, enabled: true });
    document.getElementById('recurrence-modal').classList.remove('hidden');
}

function closeRecurrenceModal() {
    document.getElementById('recurrence-modal').classList.add('hidden');
}

function saveRecurrenceDetails() {
    recurrenceDraft = collectRecurrenceForm();
    updateRecurrenceSummaryUI();
    closeRecurrenceModal();
}

function openNotesModal(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task) return;

    currentNotesTaskId = taskId;
    document.getElementById('notes-modal-text').value = task.description || '';
    currentNotesLinksDraft = normalizeTaskLinks(task.links).map(link => ({ ...link }));
    currentNotesEditingLinkId = null;
    closeTaskLinkForm();
    renderTaskLinksList();
    document.getElementById('notes-modal').classList.remove('hidden');
}

function closeNotesModal() {
    document.getElementById('notes-modal').classList.add('hidden');
    currentNotesLinksDraft = [];
    currentNotesEditingLinkId = null;
    closeTaskLinkForm();
    currentNotesTaskId = null;
}

function saveTaskNotes() {
    if (!currentNotesTaskId) return;

    const task = appData.tasks.find(t => t.id === currentNotesTaskId);
    if (!task) return;

    task.description = document.getElementById('notes-modal-text').value;
    task.links = normalizeTaskLinks(currentNotesLinksDraft);
    saveData();
    refreshView();
    closeNotesModal();
}

function renderTaskLinksList() {
    const container = document.getElementById('task-links-list');
    if (!container) return;

    if (!currentNotesLinksDraft.length) {
        container.innerHTML = '<div class="task-link-empty">No links yet. Add references, docs, or resources for this task.</div>';
        return;
    }

    container.innerHTML = currentNotesLinksDraft.map(link => {
        const safeTitle = escapeHtml(link.title);
        const safeUrl = escapeHtml(link.url);
        const domain = getLinkDomain(link.url);
        const domainHtml = domain ? `<div class="task-link-domain">${escapeHtml(domain)}</div>` : '';

        return `
            <div class="task-link-item">
                <div class="task-link-main">
                    <a class="task-link-title" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeTitle}</a>
                    ${domainHtml}
                </div>
                <div class="task-link-actions">
                    <button type="button"
                            class="task-link-action-btn"
                            onclick="openTaskLinkForm('${link.id}')"
                            title="Edit link">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button type="button"
                            class="task-link-action-btn"
                            onclick="deleteDraftTaskLink('${link.id}')"
                            title="Delete link">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function openTaskLinkForm(linkId = null) {
    const formEl = document.getElementById('task-link-form');
    const titleInput = document.getElementById('task-link-title');
    const urlInput = document.getElementById('task-link-url');
    if (!formEl || !titleInput || !urlInput) return;

    currentNotesEditingLinkId = linkId;
    const existingLink = linkId
        ? currentNotesLinksDraft.find(link => link.id === linkId)
        : null;

    titleInput.value = existingLink ? existingLink.title : '';
    urlInput.value = existingLink ? existingLink.url : '';
    formEl.classList.remove('hidden');
    titleInput.focus();
}

function closeTaskLinkForm() {
    const formEl = document.getElementById('task-link-form');
    const titleInput = document.getElementById('task-link-title');
    const urlInput = document.getElementById('task-link-url');
    if (formEl) formEl.classList.add('hidden');
    if (titleInput) titleInput.value = '';
    if (urlInput) urlInput.value = '';
    currentNotesEditingLinkId = null;
}

function saveDraftTaskLink() {
    const titleInput = document.getElementById('task-link-title');
    const urlInput = document.getElementById('task-link-url');
    if (!titleInput || !urlInput) return;

    const title = titleInput.value.trim();
    const normalizedUrl = ensureUrlProtocol(urlInput.value);
    if (!title || !normalizedUrl) return;

    try {
        new URL(normalizedUrl);
    } catch (error) {
        urlInput.focus();
        return;
    }

    if (currentNotesEditingLinkId) {
        currentNotesLinksDraft = currentNotesLinksDraft.map(link =>
            link.id === currentNotesEditingLinkId
                ? { ...link, title, url: normalizedUrl }
                : link
        );
    } else {
        currentNotesLinksDraft.push({
            id: Date.now().toString() + Math.random(),
            title,
            url: normalizedUrl
        });
    }

    closeTaskLinkForm();
    renderTaskLinksList();
}

function deleteDraftTaskLink(linkId) {
    currentNotesLinksDraft = currentNotesLinksDraft.filter(link => link.id !== linkId);
    if (currentNotesEditingLinkId === linkId) {
        closeTaskLinkForm();
    }
    renderTaskLinksList();
}

function openChecklistModal(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    if (!task) return;

    currentChecklistTaskId = taskId;
    if (!Array.isArray(task.checklist)) {
        task.checklist = [];
    }

    document.getElementById('checklist-bulk-input').value = '';
    autoResizeChecklistInput();
    renderChecklistItems();
    document.getElementById('checklist-modal').classList.remove('hidden');
}

function closeChecklistModal() {
    document.getElementById('checklist-modal').classList.add('hidden');
    currentChecklistTaskId = null;
}

function getCurrentChecklistTask() {
    if (!currentChecklistTaskId) return null;
    return appData.tasks.find(t => t.id === currentChecklistTaskId) || null;
}

function autoResizeChecklistInput() {
    const textarea = document.getElementById('checklist-bulk-input');
    if (!textarea) return;
    textarea.style.height = '40px';
    textarea.style.height = `${textarea.scrollHeight}px`;
}

function renderChecklistItems() {
    const container = document.getElementById('checklist-items-container');
    const summary = document.getElementById('checklist-summary');
    const task = getCurrentChecklistTask();
    if (!container || !task) return;

    const checklist = Array.isArray(task.checklist) ? task.checklist : [];
    const checklistStats = getChecklistStats(task);
    if (summary) {
        summary.textContent = `${checklistStats.completed} of ${checklistStats.total} completed`;
    }

    if (checklist.length === 0) {
        container.innerHTML = '<div class="checklist-empty">No checklist items yet.</div>';
        return;
    }

    container.innerHTML = checklist.map(item => `
        <div class="checklist-item ${item.done ? 'done' : ''}" data-item-id="${escapeHtml(item.id)}">
            <input type="checkbox"
                   ${item.done ? 'checked' : ''}
                   onchange="toggleChecklistItem('${item.id}')">
            <span class="checklist-item-text"
                  title="Click to edit"
                  onclick="startEditChecklistItem('${item.id}')">${escapeHtml(item.text)}</span>
            <button class="checklist-delete-btn checklist-edit-btn"
                    onclick="startEditChecklistItem('${item.id}')"
                    title="Edit checklist item">
                <i class="fa-solid fa-pen"></i>
            </button>
            <button class="checklist-delete-btn"
                    onclick="deleteChecklistItem('${item.id}')"
                    title="Delete checklist item">
                <i class="fa-solid fa-trash"></i>
            </button>
        </div>
    `).join('');
}

function addChecklistItems() {
    const task = getCurrentChecklistTask();
    const textarea = document.getElementById('checklist-bulk-input');
    if (!task || !textarea) return;

    const lines = textarea.value
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

    if (lines.length === 0) return;

    if (!Array.isArray(task.checklist)) {
        task.checklist = [];
    }

    lines.forEach(text => {
        task.checklist.push({
            id: Date.now().toString() + Math.random(),
            text,
            done: false
        });
    });

    textarea.value = '';
    autoResizeChecklistInput();
    renderChecklistItems();
}

function toggleChecklistItem(itemId) {
    const task = getCurrentChecklistTask();
    if (!task || !Array.isArray(task.checklist)) return;

    const item = task.checklist.find(entry => entry.id === itemId);
    if (!item) return;

    item.done = !item.done;
    renderChecklistItems();
}

function startEditChecklistItem(itemId) {
    const task = getCurrentChecklistTask();
    if (!task || !Array.isArray(task.checklist)) return;
    const item = task.checklist.find(entry => entry.id === itemId);
    if (!item) return;

    const container = document.getElementById('checklist-items-container');
    const row = Array.from(container.querySelectorAll('.checklist-item'))
        .find(el => el.dataset.itemId === itemId);
    const textEl = row?.querySelector('.checklist-item-text');
    if (!textEl) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'checklist-item-input';
    input.value = item.text;
    input.setAttribute('autocomplete', 'off');
    textEl.replaceWith(input);
    row.classList.add('editing');
    input.focus();
    input.select();

    let finished = false;
    const finish = (keep) => {
        if (finished) return;
        finished = true;
        const text = input.value.trim();
        if (keep && text) item.text = text;
        renderChecklistItems();
    };
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
}

function deleteChecklistItem(itemId) {
    const task = getCurrentChecklistTask();
    if (!task || !Array.isArray(task.checklist)) return;

    task.checklist = task.checklist.filter(entry => entry.id !== itemId);
    renderChecklistItems();
}

function saveChecklistModal() {
    if (!currentChecklistTaskId) return;

    saveData();
    refreshView();
    closeChecklistModal();
}

// --- LIST SWITCHING ---

function switchList(listId) {
    appData.activeListId = listId;
    setSearchPlaceholder('Search tasks...');
    
    flushNoteSave();
    // UI Updates: Show task input, hide dashboard tabs
    document.getElementById('task-input-section').classList.remove('hidden');
    document.getElementById('dashboard-tabs').classList.add('hidden');
    document.getElementById('notes-container').classList.add('hidden');
    document.getElementById('tasks-container').classList.remove('hidden');
    document.getElementById('nav-home').classList.remove('active');
    document.querySelector('.top-bar')?.classList.remove('dashboard-home');

    const activeList = appData.lists.find(l => l.id === listId);
    const titleEl = document.getElementById('current-list-title');
    titleEl.classList.remove('dashboard-title');
    titleEl.textContent = activeList ? activeList.name : 'Tasks';
    
    renderLists();
    renderTasks();
}

// --- COLOR HELPERS ---

function getStatusColor(status) {
    switch (status) {
        case 'Important': return 'var(--status-important)';
        case 'Active': return 'var(--status-active)';
        case 'Structure': return 'var(--status-structure)';
        case 'Inactive': return 'var(--status-inactive)';
        case 'Conservation': return 'var(--status-conservation)';
        case 'Done': return 'var(--status-done)';
        default: return 'var(--status-active)';
    }
}

function getPriorityColor(priority) {
    switch (priority) {
        case 'Must do':    return 'var(--prio-must)';
        case 'Should do':  return 'var(--prio-should)';
        case 'Want to do': return 'var(--prio-want)';
        case 'Could do':   return 'var(--prio-could)';
        case 'Get to do':  return 'var(--prio-get)';
        case "Won't do":   return 'var(--prio-wont)';
        default:           return 'transparent';
    }
}

// --- CUSTOM DROPDOWN DATA ---

const STATUS_VALUES = [
    'Important',
    'Active',
    'Structure',
    'Inactive',
    'Conservation',
    'Done'
];

const PRIORITY_OPTIONS = [
    { value: 'Must do',    label: 'Must do' },
    { value: 'Should do',  label: 'Should do' },
    { value: 'Want to do', label: 'Want to do' },
    { value: 'Could do',   label: 'Could do' },
    { value: 'Get to do',  label: 'Get to do' },
    { value: "Won't do",   label: "Won't do" },
    { value: '',           label: '-' }
];

const TASK_TYPE_OPTIONS = [
    { value: 'Meeting', label: 'Meeting', icon: 'fa-user-group' },
    { value: 'Appointment', label: 'Appointment', icon: 'fa-calendar-check' },
    { value: 'ASAP', label: 'ASAP', icon: 'fa-triangle-exclamation' },
    { value: 'Starred', label: 'Starred', icon: 'fa-star' },
    { value: 'Email & Messages', label: 'Email & Messages', icon: 'fa-envelope' },
    { value: 'CBF', label: 'CBF', icon: 'fa-leaf' },
    { value: 'Zen Habits', label: 'Zen Habits', icon: 'fa-spa' },
    { value: 'Birthday', label: 'Birthday', icon: 'fa-cake-candles' }
];

function getTaskTypeOption(taskType) {
    return TASK_TYPE_OPTIONS.find(option => option.value === taskType) || null;
}

function getPriorityRank(priority) {
    const rank = PRIORITY_OPTIONS.findIndex(option => option.value === (priority || ''));
    return rank === -1 ? PRIORITY_OPTIONS.length : rank;
}

// --- DROPDOWN RENDERERS ---

function renderStatusDropdown(task) {
    const statusColor = getStatusColor(task.status);
    const taskTypeOption = getTaskTypeOption(task.taskType);
    const triggerInner = taskTypeOption
        ? `<i class="fa-solid ${taskTypeOption.icon}"></i>`
        : '';
    const triggerClass = taskTypeOption
        ? 'dropdown-toggle dropdown-toggle-status compact has-task-type'
        : 'dropdown-toggle dropdown-toggle-status compact';
    const triggerStyle = taskTypeOption
        ? `color:${statusColor};`
        : `background-color:${statusColor};`;

    return `
        <div class="dropdown dropdown-status" data-task-id="${task.id}" data-field="status">
            <button type="button"
                    class="${triggerClass}"
                    style="${triggerStyle}"
                    title="${task.status}${taskTypeOption ? ` • ${taskTypeOption.label}` : ''}">
                ${triggerInner}
            </button>
            <div class="dropdown-menu">
                ${STATUS_VALUES.map(status => `
                    <div class="dropdown-option" data-value="${status}">
                        <span class="dropdown-dot" style="background-color:${getStatusColor(status)}"></span>
                        <span>${status}</span>
                    </div>
                `).join('')}
            </div>
        </div>
    `;
}

function renderPriorityDropdown(task) {
    const isEmpty = !task.priority;
    const label = task.priority || '-';
    const color = getPriorityColor(task.priority);

    return `
        <div class="dropdown dropdown-priority" data-task-id="${task.id}" data-field="priority">
            <button type="button" class="dropdown-toggle dropdown-toggle-priority ${isEmpty ? 'priority-empty' : ''}" style="background-color:${isEmpty ? 'transparent' : color};">
                ${label}
            </button>
            <div class="dropdown-menu">
                ${PRIORITY_OPTIONS.map(opt => `
                    <div class="dropdown-option" data-value="${opt.value}">
                        <span class="dropdown-dot" style="background-color:${getPriorityColor(opt.value)}"></span>
                        <span>${opt.label}</span>
                    </div>
                `).join('')}
            </div>
        </div>
    `;
}

// --- DROPDOWN INTERACTION ---

function positionDropdownMenu(dropdown) {
    if (!dropdown) return;

    dropdown.classList.remove('open-above');
    const menu = dropdown.querySelector('.dropdown-menu');
    const toggle = dropdown.querySelector('.dropdown-toggle, [data-dropdown-trigger]');
    if (!menu || !toggle) return;

    const spacing = 6;
    menu.style.top = '';
    menu.style.bottom = 'auto';
    menu.style.left = '';
    menu.style.right = 'auto';
    menu.style.maxHeight = '';
    menu.style.overflowY = '';

    const toggleRect = toggle.getBoundingClientRect();
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;
    const menuLeft = Math.max(
        spacing,
        Math.min(toggleRect.left, window.innerWidth - menuWidth - spacing)
    );
    const spaceBelow = window.innerHeight - toggleRect.bottom - spacing;
    const spaceAbove = toggleRect.top - spacing;
    const shouldOpenAbove = menuHeight > spaceBelow && spaceAbove > spaceBelow;
    const availableHeight = Math.max(120, shouldOpenAbove ? spaceAbove : spaceBelow);

    menu.style.left = `${menuLeft}px`;
    menu.style.maxHeight = `${availableHeight}px`;
    menu.style.overflowY = 'auto';

    if (shouldOpenAbove) {
        dropdown.classList.add('open-above');
        menu.style.top = `${Math.max(spacing, toggleRect.top - menuHeight - spacing)}px`;
    } else {
        menu.style.top = `${toggleRect.bottom + spacing}px`;
    }
}

function closeDropdown(dropdown) {
    if (!dropdown) return;

    const menu = dropdown.querySelector('.dropdown-menu');
    if (menu) {
        menu.style.top = '';
        menu.style.bottom = '';
        menu.style.left = '';
        menu.style.right = '';
        menu.style.maxHeight = '';
        menu.style.overflowY = '';
    }

    dropdown.classList.remove('open');
    dropdown.classList.remove('open-above');
}

function closeAllDropdowns() {
    document.querySelectorAll('.dropdown.open').forEach(closeDropdown);
}

function handleDropdownClicks(e) {
    const toggle = e.target.closest('.dropdown-toggle, [data-dropdown-trigger]');
    const option = e.target.closest('.dropdown-option');

    // Open / close menu
    if (toggle) {
        const dropdown = toggle.closest('.dropdown');
        const isOpen = dropdown.classList.contains('open');

        closeAllDropdowns();

        if (!isOpen) {
            dropdown.classList.add('open');
            positionDropdownMenu(dropdown);
        }
        return;
    }

    // Choose option
    if (option) {
        const dropdown = option.closest('.dropdown');
        const taskId = dropdown.dataset.taskId;
        const field = dropdown.dataset.field;
        const value = option.dataset.value;

        if (field === 'bulk-status') {
            bulkApplySelectedStatus(value);
            closeDropdown(dropdown);
            return;
        }
        if (field === 'bulk-priority' || field === 'bulk-type') {
            bulkApplySelectedField(field === 'bulk-priority' ? 'priority' : 'taskType', value);
            closeDropdown(dropdown);
            return;
        }

        updateTaskProperty(taskId, field, value);
        closeDropdown(dropdown);
        return;
    }

    // Click outside → close all
    if (!e.target.closest('.dropdown')) {
        closeAllDropdowns();
    }
}

// --- LIST RENDERING ---

function toggleSidebarEditMode() {
    sidebarEditMode = !sidebarEditMode;
    const btn = document.getElementById('sidebar-edit-btn');
    if (btn) btn.classList.toggle('active', sidebarEditMode);
    renderLists();
}

function toggleNotesEditMode() {
    notesEditMode = !notesEditMode;
    const btn = document.getElementById('notes-edit-btn');
    if (btn) btn.classList.toggle('active', notesEditMode);
    renderNotesList();
}

function renderLists() {
    const container = document.getElementById('list-container');
    if (!container) return;
    container.innerHTML = '';

    // 1. Render Folders
    if (appData.folders) {
        appData.folders.forEach(folder => {
            const folderDiv = document.createElement('div');
            folderDiv.className = `folder-wrapper ${folder.isOpen ? 'open' : ''} ${sidebarEditMode ? 'sidebar-edit-mode' : ''}`;
            if (sidebarEditMode) {
                folderDiv.draggable = true;
                folderDiv.addEventListener('dragstart', e => handleSidebarDragStart(e, 'folder', folder.id));
                folderDiv.addEventListener('dragend', e => handleSidebarDragEnd(e));
            }
            folderDiv.addEventListener('dragover', e => handleSidebarDragOver(e, 'folder', folder.id));
            folderDiv.addEventListener('dragleave', e => handleSidebarDragLeave(e));
            folderDiv.addEventListener('drop', e => handleSidebarDrop(e, 'folder', folder.id));

            folderDiv.innerHTML = `
                <div class="folder-header"
                     onclick="${sidebarEditMode ? '' : `toggleFolder('${folder.id}')`}"
                     oncontextmenu="handleContextMenu(event, 'folder', '${folder.id}')">
                    <i class="fa-solid fa-chevron-${folder.isOpen ? 'down' : 'right'}"></i>
                    <span>${folder.name}</span>
                </div>
                <div class="folder-content">
                    ${appData.lists
                        .filter(l => l.folderId === folder.id)
                        .map(l => generateListHtml(l))
                        .join('')}
                </div>
            `;
            container.appendChild(folderDiv);
        });
    }

    // 2. Render Standalone Lists (lists that are not in a folder)
    const standaloneLists = appData.lists.filter(l => !l.folderId);
    standaloneLists.forEach(l => {
        const div = document.createElement('div');
        div.innerHTML = generateListHtml(l);
        container.appendChild(div.firstElementChild);
    });
}

// Helper function to generate the HTML for a single list item
function generateListHtml(list) {
    const isActive = appData.activeListId === list.id ? 'active' : '';
    
    const editAttrs = sidebarEditMode
        ? `draggable="true" ondragstart="handleSidebarDragStart(event,'list','${list.id}')" ondragend="handleSidebarDragEnd(event)"`
        : '';
    return `
        <div class="nav-item ${isActive} ${sidebarEditMode ? 'sidebar-edit-mode' : ''}"
             ${editAttrs}
             onclick="${sidebarEditMode ? '' : `switchList('${list.id}')`}"
             oncontextmenu="handleContextMenu(event, 'list', '${list.id}')"
             ondragover="handleSidebarDragOver(event, 'list', '${list.id}')"
             ondragleave="handleSidebarDragLeave(event)"
             ondrop="handleSidebarDrop(event, 'list', '${list.id}')">
            <div style="display: flex; align-items: center; gap: 10px;">
                <i class="fa-solid fa-list-ul"></i> <span>${list.name}</span>${list.asanaProjectGid
                    ? `<i class="fa-solid fa-arrows-rotate list-asana-icon" title="Synced with Asana: ${escapeHtml(list.asanaProjectName || 'project')}"></i>`
                    : ''}
            </div>
        </div>
    `;
}

async function moveListToFolder(listId) {
    const list = appData.lists.find(l => l.id === listId);
    if (!list) return;

    if (!appData.folders || appData.folders.length === 0) {
        await showAlertModal({ title: 'No Folders', message: 'Create a folder first!' });
        return;
    }

    const chosen = await showPickerModal({
        title: `Move "${list.name}" to Folder`,
        items: appData.folders.map(f => ({ id: f.id, name: f.name, icon: 'folder' })),
        allowNone: true,
        noneLabel: 'None (make standalone)'
    });

    if (chosen === undefined) return;
    list.folderId = chosen;
    saveData();
    renderLists();
}


// Function to open/close folders
function toggleFolder(folderId) {
    const folder = appData.folders.find(f => f.id === folderId);
    if (folder) {
        folder.isOpen = !folder.isOpen;
        saveData();
        renderLists();
    }
}


async function createFolder() {
    const name = await showPromptModal({
        title: 'New Folder',
        message: 'Enter folder name:',
        confirmText: 'Create',
        inputPlaceholder: 'Folder name'
    });
    if (!name) return;
    
    const newFolder = {
        id: 'f' + Date.now().toString(), // Adding 'f' prefix for folder IDs
        name: name,
        isOpen: true
    };
    
    if (!appData.folders) appData.folders = [];
    appData.folders.push(newFolder);
    
    saveData();
    renderLists();
}


async function deleteList(listId) {
    const shouldDelete = await showConfirmModal({
        title: 'Delete List',
        message: 'Move this list and all its tasks to trash?',
        confirmText: 'Delete'
    });
    if (!shouldDelete) return;

    const list = appData.lists.find(l => l.id === listId);
    if (list) trashItem('list', list);
    appData.tasks.filter(t => t.listId === listId).forEach(t => trashItem('task', t));

    appData.tasks = appData.tasks.filter(t => t.listId !== listId);
    appData.lists = appData.lists.filter(l => l.id !== listId);

    // If we were on this list, pick a new active list or go to dashboard
    if (appData.activeListId === listId) {
        if (appData.lists.length > 0) {
            appData.activeListId = appData.lists[0].id;
        } else {
            appData.activeListId = 'dashboard';
        }
    }

    saveData();
    renderLists();
    refreshView();
}


// --- TASK RENDERING (REFACTORED) ---

function getSortedTasksForActiveList() {
    const statusRank = {
        'Important': 1,
        'Active': 2,
        'Structure': 3,
        'Conservation': 4,
        'Inactive': 5,
        'Done': 6
    };

    return appData.tasks
        .filter(t => t.listId === appData.activeListId)
        .filter(matchesTaskSearch)
        .sort((a, b) => {
            // 1) Status group
            const rankA = statusRank[a.status] || 99;
            const rankB = statusRank[b.status] || 99;
            if (rankA !== rankB) return rankA - rankB;

            // 2) Priority inside that status
            const prioA = getPriorityRank(a.priority);
            const prioB = getPriorityRank(b.priority);
            if (prioA !== prioB) return prioA - prioB;

            // 3) Due date: oldest first, tasks without date go last
            const dateA = a.dueDate || '';
            const dateB = b.dueDate || '';

            if (dateA && dateB && dateA !== dateB) {
                return dateA.localeCompare(dateB); // YYYY-MM-DD works lexicographically
            }
            if (dateA && !dateB) return -1;
            if (!dateA && dateB) return 1;

            // 4) If both missing or identical dueDate, keep relative order
            return 0;
        });
}


function createGroupHeader(status) {
    const header = document.createElement('div');
    header.className = 'group-header';
    const tasksInGroup = appData.tasks.filter(
        t => t.listId === appData.activeListId && t.status === status && matchesTaskSearch(t)
    );
    const totalMinutes = tasksInGroup.reduce(
        (sum, task) => sum + (parseTimeEstimate(task.timeEstimate) || 0),
        0
    );
    const timeString = formatMinutesToTime(totalMinutes);
    const totalTimeHtml = timeString
        ? `<span class="group-total-time">Total: ${timeString}</span>`
        : '';

    let bulkCheckboxHtml = '';

    if (bulkMode) {
        // All tasks in this list + status group
        const allSelected =
            tasksInGroup.length > 0 &&
            tasksInGroup.every(t => bulkSelection.has(t.id));

        bulkCheckboxHtml = `
            <input type="checkbox"
                   class="bulk-select-checkbox bulk-header-checkbox"
                   ${allSelected ? 'checked' : ''}
                   onclick="event.stopPropagation(); toggleBulkSelectByStatus('${status}')">
        `;
    }

    header.innerHTML = `
        ${bulkCheckboxHtml}
        <i class="fa-solid fa-chevron-down"></i>
        <span class="group-label" style="background-color:${getStatusColor(status)}">
            ${status}
        </span>
        ${totalTimeHtml}
        <span class="group-line"></span>
    `;
    return header;
}


function createTaskRow(task) {
    const taskDiv = document.createElement('div');
    const isDone = task.status === 'Done';
    const isBulkSelected = bulkMode && bulkSelection.has(task.id);
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const isExpanded = !!task.isExpanded;
    const showSubtaskPanel = subtasks.length > 0 && isExpanded;
    const subtaskPanelClass = showSubtaskPanel ? 'subtasks-panel' : 'subtasks-panel hidden';
    const showSubtaskToggle = subtasks.length > 0;
    const subtaskToggleHtml = showSubtaskToggle
        ? `
            <button class="subtask-toggle-btn"
                    onclick="event.stopPropagation(); toggleTaskExpanded('${task.id}')"
                    title="${isExpanded ? 'Hide subtasks' : 'Show subtasks'}">
                <i class="fa-solid fa-chevron-${isExpanded ? 'down' : 'right'}"></i>
            </button>
        `
        : '<span class="subtask-toggle-spacer"></span>';

    taskDiv.className = `task-item ${isDone ? 'task-completed' : ''} ${isBulkSelected ? 'task-selected' : ''}`;
    taskDiv.setAttribute('data-id', task.id);
    if (appData.activeListId === 'dashboard' && dashboardScope === 'all' && isTaskCBF(task)) {
        taskDiv.classList.add('task-cbf');
    }

    const dateText = formatDate(task.dueDate);

    // ----- DATE COLOR LOGIC -----
    let dateClass = '';
    if (task.dueDate) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const target = new Date(task.dueDate + 'T00:00:00');
        const diffDays = Math.ceil((target - today) / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
            dateClass = 'date-overdue';      // overdue
        } else if (diffDays === 0) {
            dateClass = 'date-today';        // today
        } else if (diffDays === 1) {
            dateClass = 'date-tomorrow';     // tomorrow
            // future dates keep default color (no extra class)
        }
    }

    const recurrenceSummary = getRecurrenceSummary(task.recurrence, task.dueDate, task);
    const recurrenceIcon = isRecurringTask(task)
        ? `<span class="task-meta-item is-recurring" title="${escapeHtml(recurrenceSummary)}">
                <i class="fa-solid fa-arrows-rotate"></i>
           </span>`
        : '';
    const hasNotes = hasTaskNotesContent(task);
    const hasChecklistItems = Array.isArray(task.checklist) && task.checklist.length > 0;
    const subtaskCount = subtasks.length;
    const checklistStats = getChecklistStats(task);
    const subtaskCountHtml = subtaskCount > 0
        ? `<span class="task-meta-item" title="${subtaskCount} subtask${subtaskCount === 1 ? '' : 's'}">
                <i class="fa-solid fa-code-branch"></i>
                <span>${subtaskCount}</span>
           </span>`
        : '';
    const checklistCountHtml = checklistStats.total > 0
        ? `<span class="task-meta-item" title="${checklistStats.completed} of ${checklistStats.total} checklist items completed">
                <i class="fa-solid fa-list-check"></i>
                <span>${checklistStats.completed}/${checklistStats.total}</span>
           </span>`
        : '';
    const taskMetaHtml = recurrenceIcon || subtaskCountHtml || checklistCountHtml
        ? `<span class="task-meta">${recurrenceIcon}${subtaskCountHtml}${checklistCountHtml}</span>`
        : '';
    taskDiv.innerHTML = `
        <div class="task-name-col">
            ${subtaskToggleHtml}

            <input type="checkbox"
                   class="bulk-select-checkbox"
                   ${isBulkSelected ? 'checked' : ''}
                   onclick="event.stopPropagation(); toggleBulkSelection('${task.id}')">

            <input type="checkbox" class="task-checkbox" ${isDone ? 'checked' : ''} 
                   onchange="toggleTaskComplete('${task.id}')">

            ${renderStatusDropdown(task)}

            <span class="task-text" onclick="editTaskText('${task.id}')">
                <span class="task-title">${escapeHtml(task.text)}</span>${task.asanaGid
                    ? '<i class="fa-solid fa-arrows-rotate task-asana-icon" title="Synced with Asana"></i>'
                    : ''}
                ${taskMetaHtml}
            </span>

            <button class="task-edit-btn" onclick="openModal('${task.id}')">
                <i class="fa-solid fa-pen"></i>
            </button>

            <button class="task-edit-btn task-notes-btn ${hasNotes ? 'has-notes' : ''}"
                    onclick="openNotesModal('${task.id}')"
                    title="Task notes">
                <i class="fa-regular fa-note-sticky"></i>
            </button>

            <button class="task-edit-btn task-checklist-btn ${hasChecklistItems ? 'has-items' : ''}"
                    onclick="openChecklistModal('${task.id}')"
                    title="Task checklist">
                <i class="fa-solid fa-list-check"></i>
            </button>

            <button class="task-edit-btn" onclick="addSubtask('${task.id}')" title="Add subtask">
                <i class="fa-solid fa-plus"></i>
            </button>
        </div>

        <div class="col-center">
            ${renderPriorityDropdown(task)}
        </div>

        <div class="col-center">
            <input type="text" class="inline-input" autocomplete="off"
                   value="${task.timeEstimate || ''}" 
                   placeholder="-"
                   onchange="saveTimeEstimate('${task.id}', this.value)">
        </div>

        <div class="col-center" id="date-container-${task.id}" 
             data-date="${task.dueDate || ''}" 
             onclick="editDate('${task.id}')">
            <span class="date-text ${dateClass}">${dateText}</span>${isCarriedOver(task)
                ? `<span class="carried-hint" title="Carried over: not done since ${escapeHtml(task.carriedFrom)}">↻ from ${escapeHtml(formatShortDate(task.carriedFrom))}</span>`
                : ''}
        </div>

        <div class="col-center" style="justify-content: flex-end;">
            <button onclick="deleteTask('${task.id}')"
                    style="border:none; background:none; color:#ddd; cursor:pointer;">
                <i class="fa-solid fa-trash"></i>
            </button>
        </div>

        ${subtasks.length > 0 ? `
            <div class="${subtaskPanelClass}">
                <div class="subtasks-list">
                    ${subtasks.map(subtask => `
                        <div class="subtask-item ${subtask.done ? 'subtask-done' : ''}">
                            <input type="checkbox"
                                   ${subtask.done ? 'checked' : ''}
                                   onchange="toggleSubtaskDone('${task.id}', '${subtask.id}')">
                            <button class="subtask-text-btn"
                                    onclick="editSubtask('${task.id}', '${subtask.id}')"
                                    title="Edit subtask">
                                ${subtask.text}
                            </button>
                            <button class="subtask-delete-btn"
                                    onclick="deleteSubtask('${task.id}', '${subtask.id}')"
                                    title="Delete subtask">
                                <i class="fa-solid fa-trash"></i>
                            </button>
                        </div>
                    `).join('')}
                </div>
            </div>
        ` : ''}
    `;

    return taskDiv;
}


function renderTasks() {
    const container = document.getElementById('tasks-container');
    container.innerHTML = '';

    const tasksToRender = getSortedTasksForActiveList();
    let lastStatus = null;

    tasksToRender.forEach(task => {
        if (task.status !== lastStatus) {
            container.appendChild(createGroupHeader(task.status));
            lastStatus = task.status;
        }

        container.appendChild(createTaskRow(task));
    });
}

// --- BULK MODE HELPERS ---

function toggleBulkMode() {
    bulkMode = !bulkMode;
    bulkSelection.clear();

    // Visual state on the button
    const bulkBtn = document.getElementById('bulk-mode-toggle');
    if (bulkBtn) {
        bulkBtn.classList.toggle('active', bulkMode);
    }

    // Body class for CSS
    document.body.classList.toggle('bulk-mode-on', bulkMode);

    updateBulkActionsBar();
    refreshView();
}

function toggleBulkSelection(taskId) {
    if (!bulkMode) return;

    if (bulkSelection.has(taskId)) {
        bulkSelection.delete(taskId);
    } else {
        bulkSelection.add(taskId);
    }

    updateBulkActionsBar();
    refreshView();
}

function clearBulkSelection() {
    bulkSelection.clear();
    updateBulkActionsBar();
}

function updateBulkActionsBar() {
    const bar = document.getElementById('bulk-actions-bar');
    const countSpan = document.getElementById('bulk-count');

    if (!bar || !countSpan) return;

    if (bulkMode && bulkSelection.size > 0) {
        bar.classList.remove('hidden');
        countSpan.textContent = `${bulkSelection.size} selected`;
    } else {
        bar.classList.add('hidden');
        countSpan.textContent = '';
    }
}

async function bulkDeleteSelectedTasks() {
    if (!bulkMode || bulkSelection.size === 0) return;

    const count = bulkSelection.size;
    const shouldDelete = await showConfirmModal({
        title: 'Delete Tasks',
        message: `Move ${count} selected task${count === 1 ? '' : 's'} to trash?`,
        confirmText: 'Delete'
    });
    if (!shouldDelete) return;

    appData.tasks.filter(t => bulkSelection.has(t.id)).forEach(t => trashItem('task', t));
    appData.tasks = appData.tasks.filter(t => !bulkSelection.has(t.id));
    saveData();
    clearBulkSelection();
    refreshView();
}

// Moves every Done task in the open list to Trash (restorable for 30 days).
async function cleanupDoneTasks() {
    const listId = appData.activeListId;
    const list = appData.lists.find(l => l.id === listId);
    if (!list) return;

    const doneTasks = appData.tasks.filter(t => t.listId === listId && t.status === 'Done');
    if (doneTasks.length === 0) {
        await showAlertModal({ title: 'Nothing to Clean Up', message: `"${list.name}" has no done tasks.` });
        return;
    }

    const count = doneTasks.length;
    const confirmed = await showConfirmModal({
        title: 'Clean Up List',
        message: `Move ${count} done task${count === 1 ? '' : 's'} from "${list.name}" to trash? You can restore them from Trash for 30 days.`,
        confirmText: `Delete ${count}`
    });
    if (!confirmed) return;

    const ids = new Set(doneTasks.map(t => t.id));
    doneTasks.forEach(t => trashItem('task', t));
    appData.tasks = appData.tasks.filter(t => !ids.has(t.id));
    ids.forEach(id => bulkSelection.delete(id));
    saveData();
    refreshView();
}

async function bulkMoveSelectedTasks() {
    if (!bulkMode || bulkSelection.size === 0) return;

    const availableLists = appData.lists.filter(l => l.id !== appData.activeListId);
    if (availableLists.length === 0) {
        await showAlertModal({ title: 'No Other Lists', message: 'Create another list first to move selected tasks.' });
        return;
    }

    const chosen = await showPickerModal({
        title: 'Move to List',
        items: availableLists.map(l => ({ id: l.id, name: l.name, icon: 'list-ul' }))
    });

    if (!chosen) return;

    appData.tasks.forEach(task => {
        if (bulkSelection.has(task.id)) task.listId = chosen;
    });

    saveData();
    clearBulkSelection();
    refreshView();
}

async function bulkCopySelectedTasks() {
    if (!bulkMode || bulkSelection.size === 0) return;

    const selectedText = appData.tasks
        .filter(task => bulkSelection.has(task.id))
        .map(task => task.text)
        .join('\n');

    if (!selectedText) return;

    try {
        await navigator.clipboard.writeText(selectedText);
        await showAlertModal({
            title: 'Copied',
            message: 'Selected task text copied to clipboard.'
        });
    } catch (error) {
        await showAlertModal({
            title: 'Copy Failed',
            message: 'Could not copy selected task text to the clipboard.'
        });
    }
}

function bulkApplySelectedStatus(nextStatus) {
    if (!bulkMode || bulkSelection.size === 0) return;
    if (!STATUS_VALUES.includes(nextStatus) || nextStatus === 'Done') return;

    appData.tasks.forEach(task => {
        if (bulkSelection.has(task.id)) {
            const previousStatus = task.status;
            task.status = nextStatus;
            applyStatusTypeRule(task, previousStatus);
        }
    });

    saveData();
    clearBulkSelection();
    refreshView();
}

function bulkApplySelectedField(field, value) {
    if (!bulkMode || bulkSelection.size === 0) return;
    if (field === 'priority' && !PRIORITY_OPTIONS.some(o => o.value === value)) return;
    if (field === 'taskType' && value !== '' && !getTaskTypeOption(value)) return;
    if (field !== 'priority' && field !== 'taskType') return;

    appData.tasks.forEach(task => {
        if (bulkSelection.has(task.id)) {
            task[field] = value;
        }
    });

    saveData();
    clearBulkSelection();
    refreshView();
}

function renderBulkFieldMenus() {
    const priorityMenu = document.getElementById('bulk-priority-menu');
    if (priorityMenu) {
        priorityMenu.innerHTML = PRIORITY_OPTIONS.map(opt => `
            <div class="dropdown-option" data-value="${escapeHtml(opt.value)}">
                <span class="dropdown-dot" style="background-color:${getPriorityColor(opt.value)}"></span>
                <span>${opt.value ? escapeHtml(opt.label) : 'None'}</span>
            </div>
        `).join('');
    }
    const typeMenu = document.getElementById('bulk-type-menu');
    if (typeMenu) {
        typeMenu.innerHTML = TASK_TYPE_OPTIONS.map(opt => `
            <div class="dropdown-option" data-value="${escapeHtml(opt.value)}">
                <i class="fa-solid ${opt.icon}" style="width:14px;text-align:center;color:#8f96a3"></i>
                <span>${escapeHtml(opt.label)}</span>
            </div>
        `).join('') + `
            <div class="dropdown-option" data-value="">
                <i class="fa-solid fa-xmark" style="width:14px;text-align:center;color:#c1c7d0"></i>
                <span>None</span>
            </div>
        `;
    }
}

function openBulkDatePicker() {
    if (!bulkMode || bulkSelection.size === 0) return;

    const panel = document.getElementById('shared-date-picker');
    if (!panel) return;

    if (!panel.classList.contains('hidden') && activeDatePickerContext === 'bulk') {
        closeBulkDatePicker();
        return;
    }

    openSharedDatePicker('bulk', 'bulk-date-trigger');
}

function closeBulkDatePicker() {
    closeModalDatePicker();
}

function bulkApplySelectedDate(nextDate) {
    if (!bulkMode || bulkSelection.size === 0 || !nextDate) return;

    appData.tasks.forEach(task => {
        if (bulkSelection.has(task.id)) {
            task.dueDate = nextDate;
        }
    });

    saveData();
    clearBulkSelection();
    closeBulkDatePicker();
    refreshView();
}

function toggleBulkSelectByStatus(status) {
    if (!bulkMode) return;

    const tasksInGroup = appData.tasks.filter(
        t => t.listId === appData.activeListId && t.status === status
    );
    if (tasksInGroup.length === 0) return;

    const allAlreadySelected = tasksInGroup.every(t => bulkSelection.has(t.id));

    if (allAlreadySelected) {
        // Deselect all tasks in this group
        tasksInGroup.forEach(t => bulkSelection.delete(t.id));
    } else {
        // Select all tasks in this group
        tasksInGroup.forEach(t => bulkSelection.add(t.id));
    }

    updateBulkActionsBar();
    refreshView();
}

function toggleBulkSelectForSection(sectionKey) {
    if (!bulkMode) return;

    const now = new Date();
    const todayStr =
        now.getFullYear() + '-' +
        String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0');
    const todayDate = new Date(todayStr + 'T00:00:00');

    let tasksInSection = [];

    if (sectionKey === 'overdue') {
        tasksInSection = appData.tasks.filter(
            t =>
                t.dueDate &&
                new Date(t.dueDate + 'T00:00:00') < todayDate &&
                t.status !== 'Done'
        );
    } else if (sectionKey.startsWith('day:')) {
        const dateStr = sectionKey.slice(4);
        tasksInSection = appData.tasks.filter(
            t => t.dueDate === dateStr && t.status !== 'Done'
        );
    } else if (sectionKey.startsWith('date:')) {
        const dateStr = sectionKey.slice(5);
        tasksInSection = appData.tasks.filter(
            t => t.dueDate === dateStr && t.status !== 'Done'
        );
    }

    tasksInSection = tasksInSection.filter(matchesDashboardScope);

    if (tasksInSection.length === 0) return;

    const allAlreadySelected = tasksInSection.every(t => bulkSelection.has(t.id));

    if (allAlreadySelected) {
        tasksInSection.forEach(t => bulkSelection.delete(t.id));
    } else {
        tasksInSection.forEach(t => bulkSelection.add(t.id));
    }

    updateBulkActionsBar();
    refreshView();
}


// --- TRASH & BACKUPS ---

function trashItem(type, data) {
    if (!appData.trash) appData.trash = [];
    appData.trash.unshift({
        id: 'tr-' + Date.now() + '-' + Math.random().toString(36).slice(2),
        type,
        data: JSON.parse(JSON.stringify(data)),
        deletedAt: new Date().toISOString()
    });
}

function cleanupTrash() {
    if (!appData.trash) return;
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    appData.trash = appData.trash.filter(item => new Date(item.deletedAt).getTime() > cutoff);
}

function openTrashModal() {
    renderTrashModal();
    document.getElementById('trash-modal').classList.remove('hidden');
}

function closeTrashModal() {
    document.getElementById('trash-modal').classList.add('hidden');
}

function openBackupsModal() {
    document.getElementById('backups-modal').classList.remove('hidden');
}

function closeBackupsModal() {
    document.getElementById('backups-modal').classList.add('hidden');
}

function renderTrashModal() {
    const body = document.getElementById('trash-modal-body');
    const emptyBtn = document.getElementById('empty-trash-btn');
    const trash = appData.trash || [];

    if (trash.length === 0) {
        body.innerHTML = '<div class="trash-empty-state"><i class="fa-solid fa-trash"></i><p>Trash is empty</p></div>';
        emptyBtn.disabled = true;
        return;
    }

    emptyBtn.disabled = false;

    const groups = { task: [], note: [], list: [], folder: [] };
    trash.forEach(item => { if (groups[item.type]) groups[item.type].push(item); });

    const labels = { task: 'Tasks', note: 'Notes', list: 'Lists', folder: 'Folders' };
    const icons  = { task: 'fa-check', note: 'fa-note-sticky', list: 'fa-list-ul', folder: 'fa-folder' };

    const now = Date.now();
    let html = '';
    for (const [type, items] of Object.entries(groups)) {
        if (!items.length) continue;
        html += `<div class="trash-group">
            <div class="trash-group-label"><i class="fa-solid ${icons[type]}"></i> ${labels[type]}</div>
            ${items.map(item => {
                const name = item.data.text || item.data.title || item.data.name || 'Untitled';
                const deleted = new Date(item.deletedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                const daysLeft = Math.max(0, Math.ceil((new Date(item.deletedAt).getTime() + 30*24*60*60*1000 - now) / 86400000));
                return `<div class="trash-item">
                    <div class="trash-item-info">
                        <span class="trash-item-name">${name}</span>
                        <span class="trash-item-meta">Deleted ${deleted} · ${daysLeft}d left</span>
                    </div>
                    <div class="trash-item-actions">
                        <button class="trash-restore-btn" onclick="restoreTrashItem('${item.id}')">
                            <i class="fa-solid fa-rotate-left"></i> Restore
                        </button>
                        <button class="trash-perm-btn" onclick="permanentDeleteTrashItem('${item.id}')" title="Delete permanently">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>
                </div>`;
            }).join('')}
        </div>`;
    }
    body.innerHTML = html;
}

function restoreTrashItem(trashId) {
    const item = (appData.trash || []).find(t => t.id === trashId);
    if (!item) return;

    if (item.type === 'task') {
        const listExists = appData.lists.some(l => l.id === item.data.listId);
        if (!listExists) {
            if (appData.lists.length === 0) {
                showAlertModal({ title: 'Cannot Restore', message: 'No lists exist to restore this task into. Create a list first.' });
                return;
            }
            item.data.listId = appData.lists[0].id;
        }
        appData.tasks.push(item.data);

    } else if (item.type === 'note') {
        if (!appData.notes) appData.notes = [];
        appData.notes.unshift(item.data);

    } else if (item.type === 'list') {
        item.data.folderId = null;
        appData.lists.push(item.data);
        // Also restore tasks that belonged to this list
        const listId = item.data.id;
        const relatedTasks = (appData.trash || []).filter(t => t.type === 'task' && t.data.listId === listId);
        relatedTasks.forEach(t => appData.tasks.push(t.data));
        const restoredIds = new Set(relatedTasks.map(t => t.id));
        appData.trash = (appData.trash || []).filter(t => !restoredIds.has(t.id));

    } else if (item.type === 'folder') {
        appData.folders.push(item.data);
    }

    appData.trash = (appData.trash || []).filter(t => t.id !== trashId);
    saveData();
    renderLists();
    renderTrashModal();
    refreshView();
}

async function permanentDeleteTrashItem(trashId) {
    const confirmed = await showConfirmModal({
        title: 'Permanently Delete',
        message: 'This item will be gone forever. Continue?',
        confirmText: 'Delete forever'
    });
    if (!confirmed) return;
    appData.trash = (appData.trash || []).filter(t => t.id !== trashId);
    saveData();
    renderTrashModal();
}

async function emptyTrash() {
    const trash = appData.trash || [];
    if (!trash.length) return;
    const confirmed = await showConfirmModal({
        title: 'Empty Trash',
        message: `Permanently delete all ${trash.length} item${trash.length === 1 ? '' : 's'}? This cannot be undone.`,
        confirmText: 'Empty Trash'
    });
    if (!confirmed) return;
    appData.trash = [];
    saveData();
    renderTrashModal();
}

// --- DELETE + STORAGE ---

async function deleteTask(taskId) {
    const shouldDelete = await showConfirmModal({
        title: 'Delete Task',
        message: 'Move this task to trash?',
        confirmText: 'Delete'
    });
    if (!shouldDelete) return;

    const task = appData.tasks.find(t => t.id === taskId);
    if (task) trashItem('task', task);
    appData.tasks = appData.tasks.filter(t => t.id !== taskId);

    if (bulkSelection && bulkSelection.has(taskId)) {
        bulkSelection.delete(taskId);
        updateBulkActionsBar();
    }

    saveData();
    refreshView();
}


// Replace your existing saveData to also update UI elements
function saveData() {
    saveAppData(appData).catch(error => {
        console.warn('Unable to complete app save.', error);
    });
    updateOverdueBadge();
}

// Create this helper to refresh whatever view is currently active
function refreshView() {
    if (appData.activeListId === 'dashboard') {
        if (activeDashboardTab === 'notes') {
            renderNotesList();
        } else {
            renderDashboard(activeDashboardTab);
        }
    } else {
        renderTasks();
    }
    renderLists();
}

async function loadData() {
    appData = await loadAppData();
    if (!appData.trash) appData.trash = [];
    if (!appData.notes) appData.notes = [];
    if (!appData.noteFolders) appData.noteFolders = [];
    if (!Array.isArray(appData.appliedEventIds)) appData.appliedEventIds = [];
    cleanupTrash();
}

// ── Stru events queue ─────────────────────────────────────────────────────────
// Stru never writes to stoa:data. Instead it appends task and subtask
// completion events to stoa:events. Stoa processes them here after startup using its own
// toggleTaskComplete() — recurrence, subtasks, and all task properties are
// handled exactly as if the user completed the task in Stoa directly.
//
// Applying an event is idempotent (it sets an explicit state), so an event that
// is delivered twice does no harm — but one that is lost can't be recovered.
// The API stores each event under its own key (GET ?events lists them, with ids);
// Stoa acknowledges only the ids it actually processed, so nothing appended in
// the meantime can be wiped. The old single-array queue is still drained for
// events queued before the API change.
async function processStruEvents() {
    // A paused tab (Stoa is open in another tab) can't save, so it must not
    // take events off the queue either: the active tab applies them.
    if (stoaTabPaused) return;
    const url = getCloudStorageUrl('stoa:events');
    // If Stoa's data didn't load, leave the queue alone: applying events to an
    // empty task list would drop them, and saving would overwrite the real data.
    if (!Array.isArray(appData?.tasks) || appData.tasks.length === 0) return;
    try {
        const legacyEvents = await fetchLegacyStruEvents(url);
        const queued = await fetchQueuedStruEvents(url);
        const events = [...legacyEvents, ...queued.map(q => q.event)];
        if (events.length === 0) return;

        console.log('[Stoa] Processing', events.length, 'event(s) from Stru');
        const changed = applyStruEvents(events);
        refreshView();

        // Only clear events once the result is safely in the cloud; if the save
        // fails they stay queued and are re-applied next time.
        if (changed > 0) {
            const saved = await saveToCloud(APP_STORAGE_KEY, appData);
            if (!saved) return;
        }

        if (legacyEvents.length > 0) {
            await sadhanasApiFetch(url, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify([]),
            });
        }
        if (queued.length > 0) {
            await sadhanasApiFetch(url, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: 'ackEvents', ids: queued.map(q => q.id) }),
            });
        }
    } catch (e) {
        console.warn('[Stoa] Could not process Stru events:', e);
    }
}

async function fetchLegacyStruEvents(url) {
    const res = await sadhanasApiFetch(url);
    if (!res.ok) return [];
    const events = await res.json();
    return Array.isArray(events) ? events : [];
}

async function fetchQueuedStruEvents(url) {
    const res = await sadhanasApiFetch(`${url}?events`);
    if (!res.ok) return [];
    const body = await res.json();
    // An API without per-key events ignores ?events and returns the legacy
    // array, which fetchLegacyStruEvents already handled.
    return body && Array.isArray(body.events) ? body.events : [];
}

// --- CHANGES FROM THE STOA CONNECTOR (Claude / Duet) ---
// The connector never touches stoa:data; it queues these events and Stoa applies
// them here with its own rules. Each carries an eventId, remembered in
// appData.appliedEventIds, so an event seen twice (e.g. after a failed save)
// is applied once.

const APPLIED_EVENT_IDS_MAX = 500;
// Removed with everything inside them (not unwrapped into text).
const NOTE_HTML_DROPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH', 'NOSCRIPT', 'TITLE', 'HEAD']);
const NOTE_HTML_ALLOWED_TAGS = new Set(['P', 'BR', 'H1', 'H2', 'H3', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'HR', 'DIV', 'SPAN']);

function wasEventApplied(event) {
    return !!event.eventId && (appData.appliedEventIds || []).includes(event.eventId);
}

function markEventApplied(event) {
    if (!event.eventId) return;
    if (!Array.isArray(appData.appliedEventIds)) appData.appliedEventIds = [];
    appData.appliedEventIds.push(event.eventId);
    if (appData.appliedEventIds.length > APPLIED_EVENT_IDS_MAX) {
        appData.appliedEventIds = appData.appliedEventIds.slice(-APPLIED_EVENT_IDS_MAX);
    }
}

// Keep only plain formatting tags and no attributes, so queued HTML can't run code.
function sanitizeNoteHtml(html) {
    const doc = new DOMParser().parseFromString(`<div>${String(html || '')}</div>`, 'text/html');
    const clean = (node) => {
        [...node.childNodes].forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) return;
            if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); return; }
            if (NOTE_HTML_DROPPED_TAGS.has(child.tagName)) { child.remove(); return; }
            clean(child);
            if (!NOTE_HTML_ALLOWED_TAGS.has(child.tagName)) {
                child.replaceWith(...child.childNodes);
                return;
            }
            [...child.attributes].forEach(attr => child.removeAttribute(attr.name));
        });
    };
    const root = doc.body.firstChild;
    clean(root);
    return root.innerHTML;
}

function isValidDueDate(value) {
    return value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function applyTaskFieldChanges(task, changes) {
    if (typeof changes.text === 'string' && changes.text.trim()) task.text = changes.text.trim();
    if (typeof changes.dueDate === 'string' && isValidDueDate(changes.dueDate)) task.dueDate = changes.dueDate;
    // The Asana sync can clear a due date and link a task to its Asana task.
    if (changes.clearDueDate === true) task.dueDate = '';
    if (typeof changes.asanaGid === 'string' && /^\d{1,30}$/.test(changes.asanaGid)) task.asanaGid = changes.asanaGid;
    if (typeof changes.priority === 'string' && PRIORITY_OPTIONS.some(o => o.value === changes.priority)) task.priority = changes.priority;
    if (typeof changes.status === 'string' && STATUS_VALUES.includes(changes.status) && changes.status !== 'Done') {
        const previousStatus = task.status;
        task.status = changes.status;
        applyStatusTypeRule(task, previousStatus);
    }
    if (typeof changes.taskType === 'string') task.taskType = normalizeTaskType(changes.taskType);
    if (typeof changes.timeEstimate === 'string') task.timeEstimate = changes.timeEstimate.trim();
    if (typeof changes.listId === 'string' && appData.lists.some(l => l.id === changes.listId)) task.listId = changes.listId;
    if (changes.recurrence && typeof changes.recurrence === 'object') task.recurrence = normalizeRecurrence(changes.recurrence, task);
}

// Returns true if the event changed something.
function applyConnectorEvent(event) {
    if (event.type === 'createTask') {
        const t = event.task || {};
        if (!t.id || appData.tasks.some(x => x.id === t.id)) return false;
        if (!appData.lists.some(l => l.id === t.listId) || !String(t.text || '').trim()) return false;
        const task = {
            id: t.id, listId: t.listId, text: '', status: 'Active', priority: '', taskType: '',
            timeEstimate: '', dueDate: '', description: typeof t.description === 'string' ? t.description : '',
            links: [], checklist: [], createdAt: new Date().toISOString(), subtasks: [], isExpanded: false,
            recurrence: createDefaultRecurrence()
        };
        applyTaskFieldChanges(task, t);
        appData.tasks.push(normalizeTask(task));
        return true;
    }
    if (event.type === 'updateTask') {
        const task = appData.tasks.find(x => x.id === event.taskId);
        if (!task) return false;
        const changes = event.changes || {};
        applyTaskFieldChanges(task, changes);
        // Completing goes through toggleTaskComplete so recurring tasks roll forward.
        if (changes.status === 'Done' && task.status !== 'Done') toggleTaskComplete(task.id);
        return true;
    }
    if (event.type === 'deleteTask') {
        // Only the Asana sync sends this (a task deleted in Asana). Like deleting in
        // Stoa, it goes to the Trash, where it can be restored for 30 days.
        const task = appData.tasks.find(x => x.id === event.taskId);
        if (!task) return false;
        trashItem('task', task);
        appData.tasks = appData.tasks.filter(t => t.id !== task.id);
        if (bulkSelection && bulkSelection.has(task.id)) bulkSelection.delete(task.id);
        return true;
    }
    if (event.type === 'setTaskNotes') {
        const task = appData.tasks.find(x => x.id === event.taskId);
        if (!task || typeof event.text !== 'string') return false;
        const current = task.description || '';
        task.description = event.mode === 'replace' || !current.trim()
            ? event.text
            : `${current.replace(/\s+$/, '')}\n\n${event.text}`;
        return true;
    }
    if (event.type === 'addSubtasks') {
        // { taskId, kind: 'subtask' | 'checklist', items: [{ id, text }] }
        const task = appData.tasks.find(x => x.id === event.taskId);
        if (!task || !Array.isArray(event.items)) return false;
        const key = event.kind === 'checklist' ? 'checklist' : 'subtasks';
        if (!Array.isArray(task[key])) task[key] = [];
        const existing = new Set([...(task.subtasks || []), ...(task.checklist || [])].map(item => item.id));
        let added = 0;
        for (const item of event.items) {
            const text = String(item?.text || '').trim();
            if (!item?.id || !text || existing.has(item.id)) continue;
            task[key].push({ id: String(item.id), text, done: false });
            existing.add(item.id);
            added++;
        }
        if (added && key === 'subtasks') task.isExpanded = true;
        return added > 0;
    }
    if (event.type === 'addTaskLinks') {
        // { taskId, links: [{ id, title, url }] }. Only web and email links.
        const task = appData.tasks.find(x => x.id === event.taskId);
        if (!task || !Array.isArray(event.links)) return false;
        if (!Array.isArray(task.links)) task.links = [];
        let added = 0;
        for (const link of event.links) {
            const title = String(link?.title || '').trim().slice(0, 300);
            const url = ensureUrlProtocol(String(link?.url || ''));
            if (!link?.id || !title || !/^(https?:\/\/|mailto:)/i.test(url)) continue;
            if (task.links.some(l => l.id === link.id || l.url === url)) continue;
            task.links.push({ id: String(link.id), title, url });
            added++;
        }
        return added > 0;
    }
    if (event.type === 'createNote') {
        const n = event.note || {};
        if (!n.id || (appData.notes || []).some(x => x.id === n.id)) return false;
        if (!Array.isArray(appData.notes)) appData.notes = [];
        const folders = getNoteFolders();
        if (event.newFolder && event.newFolder.id && event.newFolder.name && !folders.some(f => f.id === event.newFolder.id)) {
            folders.push({ id: event.newFolder.id, name: String(event.newFolder.name).trim(), collapsed: false });
        }
        const now = new Date().toISOString();
        appData.notes.unshift({
            id: n.id,
            title: String(n.title || '').trim(),
            content: sanitizeNoteHtml(n.html),
            folderId: null,
            noteFolderId: folders.some(f => f.id === n.noteFolderId) ? n.noteFolderId : null,
            pinned: !!n.pinned,
            createdAt: now,
            updatedAt: now
        });
        return true;
    }
    if (event.type === 'appendToNote') {
        const note = (appData.notes || []).find(x => x.id === event.noteId);
        if (!note) return false;
        if (note.id === activeNoteId) flushNoteSave();
        note.content = `${note.content || ''}${sanitizeNoteHtml(event.html)}`;
        note.updatedAt = new Date().toISOString();
        if (note.id === activeNoteId) document.getElementById('note-content').innerHTML = note.content;
        return true;
    }
    return false;
}

const CONNECTOR_EVENT_TYPES = new Set(['createTask', 'updateTask', 'deleteTask', 'setTaskNotes', 'addSubtasks', 'addTaskLinks', 'createNote', 'appendToNote']);

// Returns how many events actually changed something.
function applyStruEvents(events) {
    let changed = 0;
    for (const event of events) {
        if (wasEventApplied(event)) continue;
        if (CONNECTOR_EVENT_TYPES.has(event.type)) {
            if (applyConnectorEvent(event)) {
                console.log('[Stoa] Applied change from the Stoa connector:', event.type);
                changed++;
            }
            markEventApplied(event);
            continue;
        }
        if (event.eventId) markEventApplied(event);
        if (event.type === 'completeTask') {
            const task = appData.tasks.find(t => t.id === event.taskId);
            if (task && task.status !== 'Done') {
                console.log('[Stoa] Completing task from Stru:', task.id, task.title || '');
                toggleTaskComplete(task.id);
                changed++;
            }
        } else if (event.type === 'uncompleteTask') {
            const task = appData.tasks.find(t => t.id === event.taskId);
            if (task && task.status === 'Done') {
                console.log('[Stoa] Un-completing task from Stru:', task.id, task.title || '');
                task.status = 'Active';
                saveData();
                changed++;
            }
        } else if (event.type === 'completeSubtask' || event.type === 'uncompleteSubtask') {
            // Stru merges a task's subtasks and checklist into one list, so the
            // item may live in either array. Unknown IDs (added in Stru) are ignored.
            const task = appData.tasks.find(t => t.id === event.taskId);
            if (!task) continue;
            const done = event.type === 'completeSubtask';
            const item = [...(task.subtasks || []), ...(task.checklist || [])]
                .find(entry => entry.id === event.subtaskId);
            if (item && !!item.done !== done) {
                console.log('[Stoa]', done ? 'Completing' : 'Un-completing', 'subtask from Stru:', task.id, item.text || '');
                item.done = done;
                saveData();
                changed++;
            }
        }
    }
    return changed;
}

// --- TIME HELPERS ---

function parseTimeEstimate(input) {
    if (!input) return 0;
    input = input.toLowerCase().replace(/\s/g, '');

    let totalMinutes = 0;

    const hours = input.match(/(\d+(\.\d+)?)h/);
    if (hours) {
        totalMinutes += parseFloat(hours[1]) * 60;
    }

    const minutes = input.match(/(\d+)m/);
    if (minutes) {
        totalMinutes += parseInt(minutes[1]);
    }

    if (!hours && !minutes && !isNaN(input)) {
        totalMinutes = parseInt(input);
    }

    return totalMinutes;
}

function formatMinutesToTime(totalMinutes) {
    if (!totalMinutes || totalMinutes === 0) return '';

    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;

    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
}

function saveTimeEstimate(taskId, value) {
    const minutes = parseTimeEstimate(value);
    const cleanText = formatMinutesToTime(minutes);
    updateTaskProperty(taskId, 'timeEstimate', cleanText);
}

// --- INLINE TASK TEXT EDITING ---

function editTaskText(taskId) {
    const task = appData.tasks.find(t => t.id === taskId);
    const textElement = document.querySelector(`[data-id="${taskId}"] .task-text`);

    if (!task || !textElement) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.className = 'inline-input';
    input.style.fontSize = '15px';
    input.style.fontWeight = '400';
    input.value = task.text;

    input.onblur = function () {
        const newText = this.value.trim();
        if (newText !== "") {
            updateTaskProperty(taskId, 'text', newText);
        } else {
            refreshView();
        }
    };

    input.onkeypress = function (e) {
        if (e.key === 'Enter') this.blur();
    };

    textElement.replaceWith(input);
    input.focus();
}

function handleSidebarDragStart(e, type, id) {
    sidebarDrag = { type, id };
    e.dataTransfer.effectAllowed = 'move';
    e.currentTarget.classList.add('sidebar-dragging');
}

function handleSidebarDragEnd(e) {
    e.currentTarget.classList.remove('sidebar-dragging');
    sidebarDrag = null;
}

function handleSidebarDragOver(e, type, id) {
    if (!sidebarDrag || sidebarDrag.type !== type || sidebarDrag.id === id) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.add('sidebar-drag-over');
}

function handleSidebarDragLeave(e) {
    e.currentTarget.classList.remove('sidebar-drag-over');
}

function handleSidebarDrop(e, type, id) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.remove('sidebar-drag-over');
    if (!sidebarDrag || sidebarDrag.type !== type || sidebarDrag.id === id) {
        sidebarDrag = null;
        return;
    }

    if (type === 'folder') {
        const fromIdx = appData.folders.findIndex(f => f.id === sidebarDrag.id);
        const toIdx = appData.folders.findIndex(f => f.id === id);
        if (fromIdx !== -1 && toIdx !== -1) {
            const [moved] = appData.folders.splice(fromIdx, 1);
            appData.folders.splice(toIdx, 0, moved);
            saveData();
            renderLists();
        }
    } else if (type === 'list') {
        const fromIdx = appData.lists.findIndex(l => l.id === sidebarDrag.id);
        const toIdx = appData.lists.findIndex(l => l.id === id);
        const fromList = appData.lists[fromIdx];
        const toList = appData.lists[toIdx];
        if (fromIdx !== -1 && toIdx !== -1 && fromList && toList && fromList.folderId === toList.folderId) {
            const [moved] = appData.lists.splice(fromIdx, 1);
            appData.lists.splice(toIdx, 0, moved);
            saveData();
            renderLists();
        }
    }
    sidebarDrag = null;
}

// --- NOTE FOLDERS, PINNING & SEARCH ---
// appData.noteFolders: [{ id, name, collapsed }] — folders that exist only for notes.
// note.noteFolderId: the note folder it lives in (null = No folder).
// note.pinned: shown in the Pinned section at the top, whatever its folder.
// note.folderId is a separate thing: the sidebar-folder tag (PERSONAL, APPS…).

function getNoteFolders() {
    if (!Array.isArray(appData.noteFolders)) appData.noteFolders = [];
    return appData.noteFolders;
}

// The note's folder id, or null when it has none or its folder was deleted.
function getNoteFolderId(note) {
    const id = note.noteFolderId;
    return id && getNoteFolders().some(f => f.id === id) ? id : null;
}

function getNotePlainText(note) {
    const html = (note.content || '').replace(/<(\/(p|div|h[1-6]|li)|br\s*\/?)>/gi, ' $&');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

function matchesNoteSearch(note, plain, query) {
    if (!query) return true;
    return (note.title || '').toLowerCase().includes(query) || plain.toLowerCase().includes(query);
}

function renderNoteCard(note, plain) {
    const tag = note.folderId ? (appData.folders || []).find(f => f.id === note.folderId) : null;
    const preview = plain.slice(0, 90);
    const isActive = note.id === activeNoteId ? 'active' : '';
    const editAttrs = notesEditMode
        ? `draggable="true" ondragstart="handleNotesDragStart(event,'${note.id}')" ondragend="handleNotesDragEnd(event)"`
        : `onclick="selectNote('${note.id}')"`;
    return `
        <div class="note-card ${isActive} ${notesEditMode ? 'notes-edit-mode' : ''} ${note.pinned ? 'is-pinned' : ''}"
             ${editAttrs}
             ondragover="handleNotesDragOver(event,'${note.id}')"
             ondragleave="handleNotesDragLeave(event)"
             ondrop="handleNotesDrop(event,'${note.id}')">
            <div class="note-card-top">
                <div class="note-card-title">${escapeHtml(note.title || 'Untitled')}</div>
                <button class="note-pin-btn" onclick="event.stopPropagation(); toggleNotePinned('${note.id}')"
                        title="${note.pinned ? 'Unpin' : 'Pin to top'}">
                    <i class="fa-solid fa-thumbtack"></i>
                </button>
            </div>
            ${preview ? `<div class="note-card-preview">${escapeHtml(preview)}</div>` : ''}
            ${tag ? `<span class="note-folder-badge">${escapeHtml(tag.name)}</span>` : ''}
        </div>`;
}

// sectionId: 'pinned', a note folder id, or '' for No folder.
function renderNoteSectionHeader(sectionId, label, count, { collapsible, collapsed, folder }) {
    const chevron = collapsible
        ? `<i class="fa-solid fa-chevron-${collapsed ? 'right' : 'down'} note-section-chevron"></i>`
        : '';
    const icon = sectionId === 'pinned'
        ? '<i class="fa-solid fa-thumbtack note-section-icon"></i>'
        : folder ? '<i class="fa-solid fa-folder note-section-icon"></i>' : '';
    const actions = folder
        ? `<span class="note-section-actions">
               <button onclick="event.stopPropagation(); createNote('${folder.id}')" title="New note in this folder"><i class="fa-solid fa-plus"></i></button>
               <button onclick="event.stopPropagation(); renameNoteFolder('${folder.id}')" title="Rename folder"><i class="fa-solid fa-pen"></i></button>
               <button onclick="event.stopPropagation(); deleteNoteFolder('${folder.id}')" title="Delete folder"><i class="fa-solid fa-trash"></i></button>
           </span>`
        : '';
    const dragAttrs = folder && notesEditMode
        ? `draggable="true" ondragstart="handleNoteFolderDragStart(event,'${folder.id}')" ondragend="handleNoteFolderDragEnd(event)"`
        : '';
    return `
        <div class="note-section-header ${collapsible ? 'collapsible' : ''} ${dragAttrs ? 'folder-draggable' : ''}"
             ${collapsible ? `onclick="toggleNoteFolderCollapsed('${sectionId}')"` : ''}
             ${dragAttrs}
             ondragover="handleNoteSectionDragOver(event,'${sectionId}')"
             ondragleave="handleNotesDragLeave(event)"
             ondrop="handleNoteSectionDrop(event,'${sectionId}')">
            ${chevron}${icon}
            <span class="note-section-name">${escapeHtml(label)}</span>
            <span class="note-section-count">${count}</span>
            ${actions}
        </div>`;
}

function renderNotesList() {
    const listEl = document.getElementById('notes-list');
    if (!listEl) return;
    const notes = appData.notes || [];
    const folders = getNoteFolders();
    const query = getSearchQuery();

    if (notes.length === 0 && folders.length === 0) {
        listEl.innerHTML = '<div class="notes-list-empty">No notes yet</div>';
        return;
    }

    const entries = notes
        .map(note => ({ note, plain: getNotePlainText(note) }))
        .filter(({ note, plain }) => matchesNoteSearch(note, plain, query));

    if (query && entries.length === 0) {
        listEl.innerHTML = '<div class="notes-list-empty">No notes match your search</div>';
        return;
    }

    const cards = list => list.map(({ note, plain }) => renderNoteCard(note, plain)).join('');
    let html = '';

    const pinned = entries.filter(e => e.note.pinned);
    if (pinned.length) {
        html += `<div class="note-section">${renderNoteSectionHeader('pinned', 'Pinned', pinned.length, {})}${cards(pinned)}</div>`;
    }

    const unpinned = entries.filter(e => !e.note.pinned);
    folders.forEach(folder => {
        const inFolder = unpinned.filter(e => getNoteFolderId(e.note) === folder.id);
        if (query && inFolder.length === 0) return;
        const collapsed = !query && !!folder.collapsed;
        html += `<div class="note-section">
            ${renderNoteSectionHeader(folder.id, folder.name, inFolder.length, { collapsible: true, collapsed, folder })}
            ${collapsed ? '' : (inFolder.length ? cards(inFolder) : '<div class="note-section-empty">Empty</div>')}
        </div>`;
    });

    const unfiled = unpinned.filter(e => !getNoteFolderId(e.note));
    if (unfiled.length) {
        // With no note folders yet, unfiled notes list without a header, as before.
        html += folders.length
            ? `<div class="note-section">${renderNoteSectionHeader('', 'No folder', unfiled.length, {})}${cards(unfiled)}</div>`
            : cards(unfiled);
    }

    listEl.innerHTML = html;
}

function toggleNotePinned(id) {
    const note = (appData.notes || []).find(n => n.id === id);
    if (!note) return;
    if (id === activeNoteId) flushNoteSave();
    note.pinned = !note.pinned;
    saveData();
    renderNotesList();
    if (id === activeNoteId) syncNoteEditorMeta(note);
}

function toggleNoteFolderCollapsed(folderId) {
    const folder = getNoteFolders().find(f => f.id === folderId);
    if (!folder || getSearchQuery()) return;
    folder.collapsed = !folder.collapsed;
    saveData();
    renderNotesList();
}

async function createNoteFolder() {
    const name = await showPromptModal({
        title: 'New Notes Folder',
        inputPlaceholder: 'Folder name',
        confirmText: 'Create'
    });
    if (!name || !name.trim()) return null;
    const folder = { id: 'nf' + Date.now(), name: name.trim(), collapsed: false };
    getNoteFolders().push(folder);
    saveData();
    renderNotesList();
    return folder;
}

async function renameNoteFolder(folderId) {
    const folder = getNoteFolders().find(f => f.id === folderId);
    if (!folder) return;
    const name = await showPromptModal({
        title: 'Rename Folder',
        initialValue: folder.name,
        confirmText: 'Save'
    });
    if (!name || !name.trim()) return;
    folder.name = name.trim();
    saveData();
    renderNotesList();
    const active = (appData.notes || []).find(n => n.id === activeNoteId);
    if (active) syncNoteEditorMeta(active);
}

async function deleteNoteFolder(folderId) {
    const folder = getNoteFolders().find(f => f.id === folderId);
    if (!folder) return;
    const inside = (appData.notes || []).filter(n => getNoteFolderId(n) === folderId);
    const confirmed = await showConfirmModal({
        title: 'Delete Folder',
        message: inside.length
            ? `Delete “${folder.name}”? Its ${inside.length} note${inside.length === 1 ? '' : 's'} will move to No folder; no notes are deleted.`
            : `Delete the empty folder “${folder.name}”?`,
        confirmText: 'Delete'
    });
    if (!confirmed) return;
    inside.forEach(n => { n.noteFolderId = null; });
    appData.noteFolders = getNoteFolders().filter(f => f.id !== folderId);
    saveData();
    renderNotesList();
    const active = (appData.notes || []).find(n => n.id === activeNoteId);
    if (active) syncNoteEditorMeta(active);
}

async function moveActiveNoteToFolder() {
    const note = (appData.notes || []).find(n => n.id === activeNoteId);
    if (!note) return;
    flushNoteSave();
    const NEW_FOLDER = '__new_folder__';
    const chosen = await showPickerModal({
        title: 'Move to Folder',
        items: [
            ...getNoteFolders().map(f => ({ id: f.id, name: f.name, icon: 'folder' })),
            { id: NEW_FOLDER, name: 'New folder…', icon: 'folder-plus' }
        ],
        allowNone: true,
        noneLabel: 'No folder'
    });
    if (chosen === undefined) return;
    let folderId = chosen;
    if (chosen === NEW_FOLDER) {
        const folder = await createNoteFolder();
        if (!folder) return;
        folderId = folder.id;
    }
    note.noteFolderId = folderId;
    if (folderId) {
        const folder = getNoteFolders().find(f => f.id === folderId);
        if (folder) folder.collapsed = false;
    }
    note.updatedAt = new Date().toISOString();
    saveData();
    renderNotesList();
    syncNoteEditorMeta(note);
}

// Pin button and folder button in the editor header.
function syncNoteEditorMeta(note) {
    const pinBtn = document.getElementById('note-pin-btn');
    if (pinBtn) {
        pinBtn.classList.toggle('active', !!note.pinned);
        pinBtn.title = note.pinned ? 'Unpin' : 'Pin to top';
    }
    const label = document.getElementById('note-notefolder-label');
    if (label) {
        const folder = getNoteFolders().find(f => f.id === getNoteFolderId(note));
        label.textContent = folder ? folder.name : 'No folder';
    }
}

function toggleActiveNotePinned() {
    if (activeNoteId) toggleNotePinned(activeNoteId);
}

// --- NOTES DRAG & DROP (edit mode) ---
// Dropping on a card puts the note just there, in that card's section.
// Dropping on a section header moves the note into that section.

function handleNotesDragStart(e, id) {
    notesDrag = id;
    e.dataTransfer.effectAllowed = 'move';
    e.currentTarget.classList.add('notes-dragging');
}

function handleNotesDragEnd(e) {
    e.currentTarget.classList.remove('notes-dragging');
    notesDrag = null;
}

function handleNotesDragOver(e, id) {
    if (noteFolderDrag || !notesDrag || notesDrag === id) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.add('notes-drag-over');
}

function handleNoteSectionDragOver(e, sectionId) {
    if (noteFolderDrag) {
        // Folders can only be dropped on another folder's header.
        if (!sectionId || sectionId === 'pinned' || sectionId === noteFolderDrag) return;
    } else if (!notesDrag) {
        return;
    }
    e.preventDefault();
    e.currentTarget.classList.add('notes-drag-over');
}

function handleNoteFolderDragStart(e, folderId) {
    e.stopPropagation();
    noteFolderDrag = folderId;
    notesDrag = null;
    e.dataTransfer.effectAllowed = 'move';
    e.currentTarget.classList.add('notes-dragging');
}

function handleNoteFolderDragEnd(e) {
    e.currentTarget.classList.remove('notes-dragging');
    noteFolderDrag = null;
}

// Put the dragged folder where the target folder is (above it when moving up, below when moving down).
function reorderNoteFolder(draggedId, targetId) {
    const folders = getNoteFolders();
    const fromIdx = folders.findIndex(f => f.id === draggedId);
    const toIdx = folders.findIndex(f => f.id === targetId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const [item] = folders.splice(fromIdx, 1);
    folders.splice(toIdx, 0, item);
    saveData();
    renderNotesList();
}

function handleNotesDragLeave(e) {
    e.currentTarget.classList.remove('notes-drag-over');
}

function moveNoteToSection(note, sectionId) {
    if (sectionId === 'pinned') {
        note.pinned = true;
    } else {
        note.pinned = false;
        note.noteFolderId = sectionId || null;
    }
}

function handleNotesDrop(e, id) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.remove('notes-drag-over');
    if (!notesDrag || notesDrag === id) { notesDrag = null; return; }
    const notes = appData.notes || [];
    const fromIdx = notes.findIndex(n => n.id === notesDrag);
    const toIdx = notes.findIndex(n => n.id === id);
    if (fromIdx !== -1 && toIdx !== -1) {
        const target = notes[toIdx];
        const [item] = notes.splice(fromIdx, 1);
        moveNoteToSection(item, target.pinned ? 'pinned' : (getNoteFolderId(target) || ''));
        notes.splice(toIdx, 0, item);
        appData.notes = notes;
        saveData();
        renderNotesList();
        if (item.id === activeNoteId) syncNoteEditorMeta(item);
    }
    notesDrag = null;
}

function handleNoteSectionDrop(e, sectionId) {
    e.preventDefault();
    e.currentTarget.classList.remove('notes-drag-over');
    if (noteFolderDrag) {
        const dragged = noteFolderDrag;
        noteFolderDrag = null;
        if (sectionId && sectionId !== 'pinned') reorderNoteFolder(dragged, sectionId);
        return;
    }
    const note = notesDrag && (appData.notes || []).find(n => n.id === notesDrag);
    notesDrag = null;
    if (!note) return;
    moveNoteToSection(note, sectionId);
    if (sectionId && sectionId !== 'pinned') {
        const folder = getNoteFolders().find(f => f.id === sectionId);
        if (folder) folder.collapsed = false;
    }
    saveData();
    renderNotesList();
    if (note.id === activeNoteId) syncNoteEditorMeta(note);
}

// --- DASHBOARD LOGIC ---

// --- NOTES ---

function renderNotesTab() {
    flushNoteSave();
    activeDashboardTab = 'notes';

    document.getElementById('tasks-container').classList.add('hidden');
    document.getElementById('notes-container').classList.remove('hidden');

    document.getElementById('tab-day').classList.remove('active');
    document.getElementById('tab-tomorrow').classList.remove('active');
    document.getElementById('tab-week').classList.remove('active');
    document.getElementById('tab-notes').classList.add('active');
    document.getElementById('dashboard-scope')?.classList.add('hidden');
    setSearchPlaceholder('Search notes...');

    renderNotesList();
    if (activeNoteId) selectNote(activeNoteId);
}

function selectNote(id) {
    flushNoteSave();
    activeNoteId = id;
    const note = (appData.notes || []).find(n => n.id === id);
    if (!note) return;

    renderNotesList();

    document.getElementById('notes-empty-state').classList.add('hidden');
    document.getElementById('notes-editor').classList.remove('hidden');

    document.getElementById('note-title-input').value = note.title || '';
    document.getElementById('note-content').innerHTML = note.content || '';

    const folder = note.folderId ? (appData.folders || []).find(f => f.id === note.folderId) : null;
    document.getElementById('note-folder-label').textContent = folder ? folder.name : 'No tag';
    syncNoteEditorMeta(note);
}

function createNote(noteFolderId = null) {
    flushNoteSave();
    if (!appData.notes) appData.notes = [];
    const note = {
        id: 'n' + Date.now(),
        title: '',
        content: '',
        folderId: null,
        noteFolderId: noteFolderId || null,
        pinned: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
    appData.notes.unshift(note);
    const targetFolder = getNoteFolders().find(f => f.id === note.noteFolderId);
    if (targetFolder) targetFolder.collapsed = false;
    saveData();
    activeNoteId = note.id;
    renderNotesList();
    document.getElementById('notes-empty-state').classList.add('hidden');
    document.getElementById('notes-editor').classList.remove('hidden');
    document.getElementById('note-title-input').value = '';
    document.getElementById('note-content').innerHTML = '';
    document.getElementById('note-folder-label').textContent = 'No tag';
    syncNoteEditorMeta(note);
    document.getElementById('note-title-input').focus();
}

function scheduleNoteSave() {
    clearTimeout(noteSaveTimer);
    noteSaveTimer = setTimeout(flushNoteSave, 600);
}

function flushNoteSave() {
    clearTimeout(noteSaveTimer);
    if (!activeNoteId) return;
    const note = (appData.notes || []).find(n => n.id === activeNoteId);
    if (!note) return;
    const titleEl = document.getElementById('note-title-input');
    const contentEl = document.getElementById('note-content');
    if (!titleEl || !contentEl) return;
    note.title = titleEl.value.trim();
    note.content = contentEl.innerHTML;
    note.updatedAt = new Date().toISOString();
    saveData();
    renderNotesList();
}

async function changeNoteFolder() {
    if (!activeNoteId) return;
    const note = (appData.notes || []).find(n => n.id === activeNoteId);
    if (!note) return;

    if (!appData.folders || appData.folders.length === 0) {
        await showAlertModal({ title: 'No Folders', message: 'Create a folder first to assign a label.' });
        return;
    }

    const chosen = await showPickerModal({
        title: 'Assign Folder Label',
        items: appData.folders.map(f => ({ id: f.id, name: f.name, icon: 'folder' })),
        allowNone: true,
        noneLabel: 'No tag'
    });

    if (chosen === undefined) return;
    note.folderId = chosen;
    note.updatedAt = new Date().toISOString();
    saveData();
    const folder = chosen ? (appData.folders || []).find(f => f.id === chosen) : null;
    document.getElementById('note-folder-label').textContent = folder ? folder.name : 'No tag';
    renderNotesList();
}

async function deleteNote() {
    if (!activeNoteId) return;
    const confirmed = await showConfirmModal({
        title: 'Delete Note',
        message: 'Move this note to trash?',
        confirmText: 'Delete'
    });
    if (!confirmed) return;
    const note = (appData.notes || []).find(n => n.id === activeNoteId);
    if (note) trashItem('note', note);
    appData.notes = (appData.notes || []).filter(n => n.id !== activeNoteId);
    activeNoteId = null;
    saveData();
    renderNotesList();
    document.getElementById('notes-empty-state').classList.remove('hidden');
    document.getElementById('notes-editor').classList.add('hidden');
}

function applyNoteFormat(command, value = null) {
    document.getElementById('note-content').focus();
    document.execCommand(command, false, value);
    scheduleNoteSave();
}

// Divider line, with an empty line after it so you can keep typing below.
function insertNoteDivider() {
    document.getElementById('note-content').focus();
    document.execCommand('insertHTML', false, '<hr><p><br></p>');
    scheduleNoteSave();
}

function handleNoteKeydown(e) {
    if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertHTML', false, '    ');
    }
}

function showDashboard() {
    appData.activeListId = 'dashboard';
    const titleEl = document.getElementById('current-list-title');
    titleEl.classList.add('dashboard-title');
    titleEl.innerHTML = '<img src="favicon.svg" alt="Stoa" class="stoa-header-logo">';
    document.querySelector('.top-bar')?.classList.add('dashboard-home');
    
    // UI Toggles
    document.getElementById('dashboard-tabs').classList.remove('hidden');
    document.getElementById('task-input-section').classList.add('hidden');
    document.getElementById('nav-home').classList.add('active');
    
    renderLists(); // Refresh sidebar to show active state
    renderDashboard('day');
}

function startsWithCBF(name) {
    return typeof name === 'string' && name.trim().toLowerCase().startsWith('cbf');
}

// A task is CBF if its type is CBF, its list's name starts with "CBF", or its
// list sits in a folder whose name starts with "CBF" (CBF, CBF Projects, CBF Cursos…).
function isTaskCBF(task) {
    if (task.taskType === 'CBF') return true;
    const list = appData.lists.find(l => l.id === task.listId);
    if (!list) return false;
    if (startsWithCBF(list.name)) return true;
    if (list.folderId) {
        const folder = (appData.folders || []).find(f => f.id === list.folderId);
        if (folder && startsWithCBF(folder.name)) return true;
    }
    return false;
}

function matchesScope(task, scope) {
    if (scope === 'cbf') return isTaskCBF(task);
    if (scope === 'personal') return !isTaskCBF(task);
    return true;
}

function matchesDashboardScope(task) {
    return matchesScope(task, dashboardScope);
}

function setDashboardScope(scope) {
    if (!DASHBOARD_SCOPES.includes(scope)) return;
    dashboardScope = scope;
    try { localStorage.setItem(DASHBOARD_SCOPE_STORAGE_KEY, scope); } catch {}
    if (appData.activeListId === 'dashboard' && activeDashboardTab !== 'notes') {
        renderDashboard(activeDashboardTab);
    }
}

// Tasks a Home view covers, before the scope switch is applied.
function getDashboardViewTasks(viewType, todayStr, tomorrowStr) {
    const open = appData.tasks.filter(t => t.status !== 'Done' && t.dueDate && matchesTaskSearch(t));
    if (viewType === 'day') return open.filter(t => t.dueDate <= todayStr || isShowingUntilDue(t, todayStr));
    if (viewType === 'tomorrow') return open.filter(t => t.dueDate === tomorrowStr);
    const weekEnd = new Date(todayStr + 'T00:00:00');
    weekEnd.setDate(weekEnd.getDate() + 6);
    const weekEndStr = formatDateInputValue(weekEnd);
    return open.filter(t => t.dueDate >= todayStr && t.dueDate <= weekEndStr);
}

function renderDashboardScope(viewTasks) {
    const el = document.getElementById('dashboard-scope');
    if (!el) return;
    el.classList.remove('hidden');
    const cbfCount = viewTasks.filter(isTaskCBF).length;
    const counts = { all: viewTasks.length, personal: viewTasks.length - cbfCount, cbf: cbfCount };
    el.querySelectorAll('.scope-btn').forEach(btn => {
        const scope = btn.dataset.scope;
        const isActive = scope === dashboardScope;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        const countEl = btn.querySelector('.scope-count');
        if (countEl) countEl.textContent = counts[scope];
    });
}

function setSearchPlaceholder(text) {
    const input = document.getElementById('global-search');
    if (input) input.placeholder = text;
}

function renderDashboard(viewType) {
    flushNoteSave();
    setSearchPlaceholder('Search tasks...');
    activeDashboardTab = viewType;

    document.getElementById('tasks-container').classList.remove('hidden');
    document.getElementById('notes-container').classList.add('hidden');

    const container = document.getElementById('tasks-container');
    container.innerHTML = '';

    document.getElementById('tab-day').classList.toggle('active', viewType === 'day');
    document.getElementById('tab-tomorrow').classList.toggle('active', viewType === 'tomorrow');
    document.getElementById('tab-week').classList.toggle('active', viewType === 'week');
    document.getElementById('tab-notes').classList.remove('active');

    // Local YYYY-MM-DD for "today"
    const now = new Date();
    const todayStr = now.getFullYear() + '-' + 
                     String(now.getMonth() + 1).padStart(2, '0') + '-' + 
                     String(now.getDate()).padStart(2, '0');
    const todayDate = new Date(todayStr + 'T00:00:00');
    const tomorrowDate = new Date(todayDate);
    tomorrowDate.setDate(todayDate.getDate() + 1);
    const tomorrowStr =
        tomorrowDate.getFullYear() + '-' +
        String(tomorrowDate.getMonth() + 1).padStart(2, '0') + '-' +
        String(tomorrowDate.getDate()).padStart(2, '0');

    renderDashboardScope(getDashboardViewTasks(viewType, todayStr, tomorrowStr));

    if (viewType === 'day') {
        const overdue = appData.tasks.filter(
            t => t.dueDate &&
                 new Date(t.dueDate + 'T00:00:00') < todayDate &&
                 t.status !== 'Done' &&
                 matchesTaskSearch(t) &&
                 matchesDashboardScope(t)
        );
        const dueToday = appData.tasks.filter(
            t => (t.dueDate === todayStr || isShowingUntilDue(t, todayStr)) &&
                 t.status !== 'Done' &&
                 matchesTaskSearch(t) &&
                 matchesDashboardScope(t)
        );

renderDashboardSection(container, 'Overdue', overdue, true, 'overdue');
renderDashboardSection(container, 'Today', dueToday, false, 'day:' + todayStr);
    } else if (viewType === 'tomorrow') {
        const dueTomorrow = appData.tasks.filter(
            t => t.dueDate === tomorrowStr &&
                 t.status !== 'Done' &&
                 matchesTaskSearch(t) &&
                 matchesDashboardScope(t)
        );

        renderDashboardSection(container, 'Tomorrow', dueTomorrow, false, 'day:' + tomorrowStr);
    } else {
        renderWeekView(container, todayDate);
    }
}

function renderDashboardSection(container, title, tasks, isOverdue, sectionKey) {
    if (tasks.length === 0 && !isOverdue) return; // Hide empty non-overdue sections

    // Within a dashboard date bucket, keep tasks ordered by picker priority sequence.
    // Overdue can still span multiple dates, so use due date as a secondary key there.
    const sortedTasks = [...tasks].sort((a, b) => {
        const prioA = getPriorityRank(a.priority);
        const prioB = getPriorityRank(b.priority);
        if (prioA !== prioB) return prioA - prioB;

        const dateA = a.dueDate || '';
        const dateB = b.dueDate || '';

        if (dateA && dateB && dateA !== dateB) {
            return dateA.localeCompare(dateB);
        }
        if (dateA && !dateB) return -1;
        if (!dateA && dateB) return 1;
        return 0; // same or both empty → keep relative order
    });

    // Total time for this group
    const totalMinutes = sortedTasks.reduce(
        (sum, t) => sum + (parseTimeEstimate(t.timeEstimate) || 0),
        0
    );
    const timeString = formatMinutesToTime(totalMinutes);

    // Fallback key if older calls do not pass one
    if (!sectionKey) {
        sectionKey = isOverdue ? 'overdue' : title.toLowerCase();
    }

    const allSectionSelected =
        bulkMode &&
        sortedTasks.length > 0 &&
        sortedTasks.every(t => bulkSelection.has(t.id));

    const headerCheckboxHtml =
        bulkMode && sortedTasks.length > 0
            ? `
                <input type="checkbox"
                       class="bulk-select-checkbox section-bulk-checkbox"
                       ${allSectionSelected ? 'checked' : ''}
                       onclick="event.stopPropagation(); toggleBulkSelectForSection('${sectionKey}')">
              `
            : '';

    const sectionWrap = document.createElement('div');
    sectionWrap.className = 'dashboard-section';
    
    sectionWrap.innerHTML = `
        <div class="section-header ${isOverdue ? 'overdue' : ''}">
            <div class="section-title">
                ${headerCheckboxHtml}
                <i class="fa-solid fa-chevron-down"></i> ${title} 
                <span class="count-badge">${sortedTasks.length}</span>
                ${timeString ? `<span class="section-total-time">Total: ${timeString}</span>` : ''}
            </div>
        </div>
        <div class="section-content"></div>
    `;

    const contentArea = sectionWrap.querySelector('.section-content');
    // An empty Overdue section starts folded; click its header to open it.
    if (isOverdue && sortedTasks.length === 0) {
        sectionWrap.querySelector('.section-header').classList.add('collapsed');
        contentArea.classList.add('hidden');
    }
    if (sortedTasks.length === 0) {
        contentArea.innerHTML = `<div class="empty-state">No ${title.toLowerCase()} tasks!</div>`;
    } else {
        sortedTasks.forEach(task => contentArea.appendChild(createTaskRow(task)));
    }

    container.appendChild(sectionWrap);
}


function renderWeekView(container, startDate) {
    for (let i = 0; i < 7; i++) {
        const date = new Date(startDate);
        date.setDate(startDate.getDate() + i);

        const dateString = date.toISOString().split('T')[0];

        // Tasks due on this specific calendar day, excluding Done
        const dayTasks = appData.tasks.filter(
            t => t.dueDate === dateString &&
                 t.status !== 'Done' &&
                 matchesTaskSearch(t) &&
                 matchesDashboardScope(t)
        );

        // Label for that day
        let title = '';
        if (i === 0) {
            title = 'Today';
        } else if (i === 1) {
            title = 'Tomorrow';
        } else {
            title = date.toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'short',
                day: 'numeric'
            });
        }

        // This call will show:
        // - the day name
        // - the count badge
        // - "Total: Xh Ym" for that day's tasks
        renderDashboardSection(container, title, dayTasks, false, 'date:' + dateString);
    }
}

// Update the Badge in Sidebar
function updateOverdueBadge() {
    const now = new Date();
    const todayStr =
        now.getFullYear() + '-' +
        String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0');

    const overdueCount = appData.tasks.filter(t => {
        return t.status !== 'Done'
            && t.dueDate
            && t.dueDate < todayStr; // strictly before today
    }).length;

    const badge = document.getElementById('overdue-badge');
    if (overdueCount > 0) {
        badge.innerText = overdueCount;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

let contextMenuTarget = { type: null, id: null };

function handleContextMenu(e, type, id) {
    e.preventDefault();
    contextMenuTarget = { type, id };

    const menu = document.getElementById('context-menu');
    const moveOption = document.getElementById('move-option');

    // Only show "Move to Folder" and "Link to Asana" if we right-clicked a LIST
    const asanaOption = document.getElementById('asana-link-option');
    if (type === 'list') {
        moveOption.style.display = 'flex';
        asanaOption.style.display = 'flex';
    } else {
        moveOption.style.display = 'none';
        asanaOption.style.display = 'none';
    }

    menu.classList.remove('hidden');
    menu.style.top = `${e.clientY}px`;
    menu.style.left = `${e.clientX}px`;

    document.addEventListener('click', () => menu.classList.add('hidden'), { once: true });
}

// --- ASANA LINK ---
// A list can be linked to one Asana project. The sync itself runs in a separate
// Cloudflare Worker (sadhanas/stoa-asana-sync) every few minutes: it reads the
// lists' asanaProjectGid, and sends its changes through the same event queue as
// the Stoa connector. It also publishes the Asana projects under this key.
const ASANA_PROJECTS_KEY = 'asana-projects';
let asanaLinkListId = null;

async function openAsanaLinkModal(listId) {
    const list = appData.lists.find(l => l.id === listId);
    if (!list) return;
    asanaLinkListId = listId;

    const select = document.getElementById('asana-project-select');
    const status = document.getElementById('asana-link-status');
    document.getElementById('asana-link-title').textContent = `Link "${list.name}" to Asana`;
    select.innerHTML = '<option value="">Loading projects…</option>';
    select.disabled = true;
    status.textContent = '';
    document.getElementById('asana-link-modal').classList.remove('hidden');

    let info = null;
    try {
        const res = await sadhanasApiFetch(getCloudStorageUrl(ASANA_PROJECTS_KEY));
        if (res.ok) info = await res.json();
    } catch (error) {
        console.warn('[Stoa] Could not load Asana projects:', error);
    }
    if (asanaLinkListId !== listId) return;

    const projects = Array.isArray(info?.projects) ? info.projects : [];
    const showWorkspace = new Set(projects.map(p => p.workspace)).size > 1;
    const options = [['', 'Not linked']];
    projects.forEach(p => options.push([String(p.gid), showWorkspace ? `${p.name} (${p.workspace})` : p.name]));
    if (list.asanaProjectGid && !projects.some(p => String(p.gid) === list.asanaProjectGid)) {
        options.push([list.asanaProjectGid, list.asanaProjectName || 'Linked project']);
    }
    select.innerHTML = options
        .map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`)
        .join('');
    select.value = list.asanaProjectGid || '';
    select.disabled = false;
    syncAsanaSendExistingRow();

    if (!info) {
        status.textContent = "The Asana sync isn't set up yet, so there are no projects to choose from.";
    } else if (info.error) {
        status.textContent = `The Asana sync has a problem: ${info.error}`;
    } else if (info.account) {
        status.textContent = `Connected to Asana as ${info.account}.`;
    }
}

// Open tasks in the list that aren't linked to Asana yet.
function getUnsentAsanaTasks(list) {
    return appData.tasks.filter(t => t.listId === list.id && t.status !== 'Done' && !t.asanaGid);
}

function syncAsanaSendExistingRow() {
    const list = appData.lists.find(l => l.id === asanaLinkListId);
    const select = document.getElementById('asana-project-select');
    const row = document.getElementById('asana-send-existing-row');
    const box = document.getElementById('asana-send-existing');
    if (!list || !row) return;
    const unsent = getUnsentAsanaTasks(list).length;
    const linkingNew = select.value && select.value !== (list.asanaProjectGid || '');
    row.classList.toggle('hidden', !select.value || unsent === 0);
    document.getElementById('asana-send-existing-count').textContent = `(${unsent})`;
    // On by default when linking; for a list that's already linked, you tick it.
    box.checked = !!linkingNew;
}

function closeAsanaLinkModal() {
    document.getElementById('asana-link-modal').classList.add('hidden');
    asanaLinkListId = null;
}

async function saveAsanaLink() {
    const list = appData.lists.find(l => l.id === asanaLinkListId);
    if (!list) return closeAsanaLinkModal();
    const select = document.getElementById('asana-project-select');
    const gid = select.disabled ? (list.asanaProjectGid || '') : select.value;

    const other = gid && appData.lists.find(l => l.id !== list.id && l.asanaProjectGid === gid);
    if (other) {
        await showAlertModal({
            title: 'Already Linked',
            message: `"${other.name}" is already linked to that Asana project. A project can be linked to one list.`
        });
        return;
    }

    const sendExisting = !!gid && document.getElementById('asana-send-existing').checked
        && !document.getElementById('asana-send-existing-row').classList.contains('hidden');
    if (gid !== (list.asanaProjectGid || '') || sendExisting) {
        if (gid !== (list.asanaProjectGid || '')) delete list.asanaSendExistingAt;
        if (gid) {
            if (gid !== list.asanaProjectGid) {
                list.asanaProjectGid = gid;
                list.asanaProjectName = select.options[select.selectedIndex]?.text || '';
                // Tasks added after this moment are sent to Asana.
                list.asanaLinkedAt = new Date().toISOString();
            }
            // ...and with the box ticked, the open tasks already in the list too.
            if (sendExisting) list.asanaSendExistingAt = new Date().toISOString();
        } else {
            delete list.asanaProjectGid;
            delete list.asanaProjectName;
            delete list.asanaLinkedAt;
        }
        saveData();
        renderLists();
        refreshView();
    }
    closeAsanaLinkModal();
}

async function renameItem() {
    const { type, id } = contextMenuTarget;
    let item;
    
    if (type === 'folder') {
        item = appData.folders.find(f => f.id === id);
    } else {
        item = appData.lists.find(l => l.id === id);
    }

    if (!item) return;

    const newName = await showPromptModal({
        title: `Rename ${type === 'folder' ? 'Folder' : 'List'}`,
        message: `Rename ${type}:`,
        confirmText: 'Save',
        inputPlaceholder: 'Name',
        initialValue: item.name
    });
    if (newName && newName.trim() !== "") {
        item.name = newName.trim();
        saveData();
        renderLists();
        
        // If it's the active list, update the header title
        if (type === 'list' && appData.activeListId === id) {
            document.getElementById('current-list-title').innerText = newName;
        }
    }
}

async function deleteItem() {
    const { type, id } = contextMenuTarget;

    if (type === 'folder') {
        const shouldDelete = await showConfirmModal({
            title: 'Delete Folder',
            message: 'Are you sure you want to delete this folder?',
            confirmText: 'Delete'
        });
        if (!shouldDelete) return;

        const folder = appData.folders.find(f => f.id === id);
        if (folder) trashItem('folder', folder);
        appData.folders = appData.folders.filter(f => f.id !== id);
        appData.lists.forEach(l => { if (l.folderId === id) l.folderId = null; });

        saveData();
        renderLists();
    } else if (type === 'list') {
        // Let deleteList handle confirmation and UI updates
        deleteList(id);
    }
}

// --- COLLAPSIBLE GROUPS & SECTIONS ---

// Global click handler: recurrence pills + collapsible groups/sections
document.addEventListener('click', (e) => {
    // 1) Recurrence day pills
    if (e.target.classList.contains('day-pill')) {
        e.target.classList.toggle('selected');
        return; // Stop here so we do not also treat it as a header click
    }

    // 2) Collapse/expand status groups inside lists
    const groupHeader = e.target.closest('.group-header');
    if (groupHeader) {
        const isCollapsed = groupHeader.classList.toggle('collapsed');

        // Hide or show all task rows until the next group-header
        let sibling = groupHeader.nextElementSibling;
        while (sibling && !sibling.classList.contains('group-header')) {
            if (sibling.classList.contains('task-item')) {
                sibling.classList.toggle('hidden', isCollapsed);
            }
            sibling = sibling.nextElementSibling;
        }
        return; // Avoid also triggering section logic
    }

    // 3) Collapse/expand dashboard sections (Overdue, Today, each day in Week tab)
    const sectionHeader = e.target.closest('.section-header');
    if (sectionHeader) {
        const section = sectionHeader.parentElement;
        const content = section.querySelector('.section-content');
        const isCollapsed = sectionHeader.classList.toggle('collapsed');

        if (content) {
            content.classList.toggle('hidden', isCollapsed);
        }
    }
});
