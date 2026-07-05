/* global jQuery, $, toastr */

import { eventSource, event_types, sendTextareaMessage } from '../../../../script.js';

const MQ_STORAGE_KEY = 'st_sequential_messages_cards_v2';
const LEGACY_STORAGE_KEY = 'st_sequential_messages_draft_v1';

/** @typedef {{ id: string; text: string; status: 'pending' | 'sending' | 'done' | 'error'; error?: string }} QueueItem */

let queue = /** @type {QueueItem[]} */ ([]);
let armed = false;
let paused = false;
let processing = false;
let currentId = '';
let lastFocusedId = '';
let armedAt = 0;
let waitingForManualReply = false;
let userMessageSeenAfterArm = false;
let aiReplySeenAfterArm = false;
let idleProcessTimer = null;
let lastTriggerReason = '';
let lastEditorFocusAt = 0;
let lastEditorBlurAt = 0;
let lastEditorInputAt = 0;
let lastEnterActionAt = 0;
let lastEditorElement = null;
let lastEnterActionKey = '';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function uid() {
    try {
        return crypto.randomUUID();
    } catch {
        return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
}

function toast(type, message) {
    if (typeof toastr !== 'undefined' && toastr[type]) {
        toastr[type](message);
    } else {
        console.log(`[Follow-up Queue] ${type}: ${message}`);
    }
}

function getTextarea() {
    return $('#send_textarea');
}

function getSendButton() {
    return $('#send_but');
}

function splitMessages(raw) {
    const text = String(raw || '').replace(/\r\n/g, '\n').trim();
    if (!text) return [];

    if (/^---+$/m.test(text)) {
        return text
            .split(/\n\s*---+\s*\n/g)
            .map(x => x.trim())
            .filter(Boolean);
    }

    return text
        .split('\n')
        .map(x => x.trim())
        .filter(Boolean);
}

function normalizeQueue() {
    queue = queue.filter(item => item && item.id);
    if (!queue.length) {
        queue.push({ id: uid(), text: '', status: 'pending' });
    }
}

function loadDraft() {
    try {
        const saved = localStorage.getItem(MQ_STORAGE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) {
                queue = parsed.map((text) => ({
                    id: uid(),
                    text: String(text || ''),
                    status: 'pending',
                }));
                normalizeQueue();
                return;
            }
        }

        const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
        const parts = splitMessages(legacy || '');
        queue = parts.length
            ? parts.map(text => ({ id: uid(), text, status: 'pending' }))
            : [{ id: uid(), text: '', status: 'pending' }];
    } catch {
        queue = [{ id: uid(), text: '', status: 'pending' }];
    }
}

function saveDraft() {
    try {
        localStorage.setItem(MQ_STORAGE_KEY, JSON.stringify(queue.map(x => x.text || '')));
    } catch (e) {
        console.warn('[Follow-up Queue] save draft failed:', e);
    }
}

function statusLabel(status) {
    switch (status) {
        case 'pending': return '等待';
        case 'sending': return '发送中';
        case 'done': return '完成';
        case 'error': return '失败';
        default: return status;
    }
}

function getStateText() {
    if (armed && paused) return '已暂停';
    if (armed && processing) return '正在自动发送后续消息';
    if (armed && waitingForManualReply && !userMessageSeenAfterArm) return '监听中：你先手动发第一条';
    if (armed && waitingForManualReply && userMessageSeenAfterArm && !aiReplySeenAfterArm) return '已收到你的第一条，等 AI 回复完';
    if (armed && waitingForManualReply && aiReplySeenAfterArm) return 'AI 已回复，准备自动续发';
    if (armed) return '监听中：等 AI 回复完再接着发';
    return '未启用';
}

function getCounts() {
    return {
        total: queue.filter(x => String(x.text || '').trim()).length,
        done: queue.filter(x => x.status === 'done').length,
        sending: queue.filter(x => x.status === 'sending').length,
        pending: queue.filter(x => x.status === 'pending' && String(x.text || '').trim()).length,
        error: queue.filter(x => x.status === 'error').length,
    };
}

function isPanelOpen() {
    return $('#mq_panel').length && !$('#mq_panel').hasClass('displayNone');
}

function isPlainEnterEvent(e) {
    return e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing;
}

function getCardIdFromElement(el) {
    return String(el?.closest?.('.mq_card')?.getAttribute('data-id') || '');
}

function updateStatusUi() {
    const counts = getCounts();
    $('#mq_state_pill').toggleClass('mq_state_on', armed).text(getStateText());
    $('#mq_status').text(`总数 ${counts.total}｜完成 ${counts.done}｜发送中 ${counts.sending}｜等待 ${counts.pending}｜失败 ${counts.error}`);
    $('#mq_arm').prop('disabled', armed || counts.pending === 0);
    $('#mq_pause').prop('disabled', !armed || paused);
    $('#mq_resume').prop('disabled', !armed || !paused);
    $('#mq_stop').prop('disabled', !armed);
}

function syncCardsToQueue() {
    const seen = new Set();
    $('#mq_cards .mq_card').each(function () {
        const id = String($(this).attr('data-id') || '');
        const item = queue.find(x => x.id === id);
        if (!item) return;
        const text = String($(this).find('.mq_card_text').val() || '');
        item.text = text;
        if (item.status !== 'sending' && item.status !== 'done') {
            item.status = text.trim() ? 'pending' : 'pending';
            item.error = '';
        }
        seen.add(id);
    });
    queue = queue.filter(x => seen.has(x.id));
    normalizeQueue();
    saveDraft();
}

function buildCard(item, index) {
    const disabled = item.status === 'sending';
    const $card = $('<div class="mq_card" />')
        .attr('data-id', item.id)
        .addClass(`mq_card_${item.status}`);

    const $top = $('<div class="mq_card_top" />');
    $('<div class="mq_card_no" />').text(String(index + 1).padStart(2, '0')).appendTo($top);

    const $meta = $('<div class="mq_card_meta" />');
    $('<div class="mq_card_label" />').text(index === 0 ? '第 1 条后续消息' : `第 ${index + 1} 条后续消息`).appendTo($meta);
    $('<div class="mq_card_hint" />').text('Enter 下一条，Shift+Enter 换行').appendTo($meta);
    $top.append($meta);

    $('<div class="mq_card_status" />').text(statusLabel(item.status)).appendTo($top);

    const $textarea = $('<textarea class="mq_card_text text_pole textarea_compact" rows="2" spellcheck="false" />')
        .attr('placeholder', index === 0 ? '这里写你预设好的第二条消息…' : '继续写下一条后续消息…')
        .attr('aria-label', index === 0 ? '第 1 条后续消息' : `第 ${index + 1} 条后续消息`)
        .val(item.text || '')
        .prop('disabled', disabled);

    const $actions = $('<div class="mq_card_actions" />');
    $('<button type="button" class="menu_button mq_next" title="新建或跳到下一条；快捷键：Enter">下一条 <span>↵</span></button>').appendTo($actions);
    $('<button type="button" class="menu_button mq_card_btn mq_move_up" title="上移"><i class="fa-solid fa-arrow-up"></i></button>').appendTo($actions);
    $('<button type="button" class="menu_button mq_card_btn mq_move_down" title="下移"><i class="fa-solid fa-arrow-down"></i></button>').appendTo($actions);
    $('<button type="button" class="menu_button mq_card_btn mq_duplicate" title="复制此条"><i class="fa-regular fa-copy"></i></button>').appendTo($actions);
    $('<button type="button" class="menu_button mq_card_btn mq_delete" title="删除"><i class="fa-solid fa-trash"></i></button>').appendTo($actions);

    if (item.error) {
        $('<div class="mq_card_error" />').text(item.error).appendTo($card);
    }

    $card.append($top, $textarea, $actions);
    return $card;
}

function renderQueue(focusId = '', placeCursorAtEnd = true) {
    const $cards = $('#mq_cards');
    if (!$cards.length) return;

    normalizeQueue();
    $cards.empty();
    queue.forEach((item, index) => $cards.append(buildCard(item, index)));

    updateStatusUi();

    if (focusId) {
        const el = $(`#mq_cards .mq_card[data-id="${CSS.escape(focusId)}"] .mq_card_text`)[0];
        if (el) {
            el.focus();
            if (placeCursorAtEnd) {
                const len = el.value.length;
                el.setSelectionRange(len, len);
            }
        }
    }
}

function focusCard(id) {
    lastFocusedId = id;
    renderQueue(id);
}

function addCardAfter(id, text = '') {
    syncCardsToQueue();
    const index = queue.findIndex(x => x.id === id);
    const item = { id: uid(), text, status: 'pending' };
    if (index === -1) {
        queue.push(item);
    } else {
        queue.splice(index + 1, 0, item);
    }
    saveDraft();
    focusCard(item.id);
    return item.id;
}

function moveToNextCardById(id) {
    syncCardsToQueue();
    const index = queue.findIndex(x => x.id === id);
    const next = queue[index + 1];
    if (next) {
        focusCard(next.id);
    } else {
        addCardAfter(id);
    }
}

function importBulkText() {
    const parts = splitMessages($('#mq_bulk_text').val());
    if (!parts.length) {
        toast('warning', '没有可导入的消息。默认一行一条；多行消息请用单独一行 --- 分隔。');
        return;
    }
    queue = parts.map(text => ({ id: uid(), text, status: 'pending' }));
    armed = false;
    paused = false;
    processing = false;
    currentId = '';
    saveDraft();
    renderQueue(queue[0]?.id || '');
    toast('success', `已导入 ${queue.length} 条后续消息`);
}

function resetDoneToPending() {
    queue.forEach(item => {
        if (item.status === 'done' || item.status === 'error') {
            item.status = 'pending';
            item.error = '';
        }
    });
    saveDraft();
    renderQueue(lastFocusedId);
}

function isSendButtonReady() {
    const $btn = getSendButton();
    if (!$btn.length) return false;
    const html = String($btn.html() || '');
    const title = String($btn.attr('title') || '');
    const hasStop = $btn.find('.fa-stop, .fa-square').length > 0 || html.includes('fa-stop') || html.includes('fa-square') || /stop/i.test(title);
    const disabled = Boolean($btn.prop('disabled')) || $btn.hasClass('disabled');
    return !hasStop && !disabled;
}

function hasPendingQueueItem() {
    return queue.some(x => x.status === 'pending' && String(x.text || '').trim());
}

function clearIdleProcessTimer() {
    if (idleProcessTimer) {
        clearTimeout(idleProcessTimer);
        idleProcessTimer = null;
    }
}

function resetArmSignals() {
    waitingForManualReply = false;
    userMessageSeenAfterArm = false;
    aiReplySeenAfterArm = false;
    lastTriggerReason = '';
    armedAt = 0;
    clearIdleProcessTimer();
}

function setMainTextareaValue(text) {
    const $textarea = getTextarea();
    if (!$textarea.length) throw new Error('找不到输入框 #send_textarea');
    const el = /** @type {HTMLTextAreaElement} */ ($textarea[0]);
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    $textarea.trigger('input').trigger('change');
}

function scheduleProcessAfterAiIdle(reason = 'event') {
    if (!armed || paused || processing) return;
    if (!waitingForManualReply || !userMessageSeenAfterArm || !aiReplySeenAfterArm) return;
    if (!hasPendingQueueItem()) {
        armed = false;
        resetArmSignals();
        renderQueue(lastFocusedId);
        return;
    }

    lastTriggerReason = reason;
    updateStatusUi();
    clearIdleProcessTimer();

    const startedAt = Date.now();
    const waitLoop = () => {
        idleProcessTimer = null;
        if (!armed || paused || processing) return;
        if (!hasPendingQueueItem()) {
            armed = false;
            resetArmSignals();
            renderQueue(lastFocusedId);
            return;
        }

        if (isSendButtonReady()) {
            waitingForManualReply = false;
            console.log('[Follow-up Queue] AI idle, sending queued follow-up messages:', reason);
            void processPendingQueue();
            return;
        }

        if (Date.now() - startedAt > 45000) {
            console.warn('[Follow-up Queue] still waiting for send button to become ready:', reason);
        }

        idleProcessTimer = setTimeout(waitLoop, 700);
    };

    idleProcessTimer = setTimeout(waitLoop, 350);
}

function waitForAiToFinish(timeoutMs = 180000) {
    return new Promise(resolve => {
        let settled = false;
        let poll = null;
        let eventCb = null;

        const finish = (reason) => {
            if (settled) return;
            settled = true;
            if (poll) clearInterval(poll);
            try {
                if (eventCb) eventSource.off(event_types.GENERATION_ENDED, eventCb);
            } catch {}
            resolve(reason);
        };

        try {
            eventCb = () => finish('event');
            eventSource.on(event_types.GENERATION_ENDED, eventCb);
        } catch (e) {
            console.warn('[Follow-up Queue] generation listener failed:', e);
        }

        setTimeout(() => {
            poll = setInterval(() => {
                if (!armed) {
                    finish('stopped');
                    return;
                }
                if (isSendButtonReady()) {
                    finish('button-ready');
                }
            }, 700);
        }, 2500);

        setTimeout(() => finish('timeout'), timeoutMs);
    });
}

async function sendText(text) {
    setMainTextareaValue('');
    await sleep(80);
    setMainTextareaValue(text);
    await sleep(250);

    if (typeof sendTextareaMessage === 'function') {
        await sendTextareaMessage();
        return 'sendTextareaMessage';
    }

    const $send = getSendButton();
    if (!$send.length) throw new Error('找不到发送按钮 #send_but');

    const finishPromise = waitForAiToFinish();
    $send[0]?.click?.();
    return finishPromise;
}

function armQueue() {
    syncCardsToQueue();
    const counts = getCounts();
    if (!counts.pending) {
        toast('info', '没有待发送的后续消息');
        return;
    }

    armed = true;
    paused = false;
    processing = false;
    currentId = '';
    armedAt = Date.now();
    waitingForManualReply = true;
    userMessageSeenAfterArm = false;
    aiReplySeenAfterArm = false;
    lastTriggerReason = '';
    clearIdleProcessTimer();
    renderQueue(lastFocusedId);
    toast('info', '已启用等待：你现在正常发送第一条，AI 回复完后会自动发送后续消息');
}

async function processPendingQueue() {
    if (!armed || processing) return;
    processing = true;
    renderQueue(lastFocusedId);

    while (armed) {
        if (paused) {
            renderQueue(lastFocusedId);
            await sleep(500);
            continue;
        }

        const item = queue.find(x => x.status === 'pending' && String(x.text || '').trim());
        if (!item) {
            armed = false;
            paused = false;
            processing = false;
            currentId = '';
            resetArmSignals();
            renderQueue(lastFocusedId);
            toast('success', '后续消息队列已完成');
            return;
        }

        currentId = item.id;
        item.status = 'sending';
        item.error = '';
        renderQueue(item.id);

        try {
            const reason = await sendText(item.text.trim());
            if (!armed) {
                item.status = 'pending';
                break;
            }
            item.status = 'done';
            console.log('[Follow-up Queue] message done:', { id: item.id, reason });
            saveDraft();
            renderQueue(item.id);
            await sleep(1000);
        } catch (e) {
            item.status = 'error';
            item.error = String(e && e.message ? e.message : e);
            armed = false;
            paused = false;
            processing = false;
            currentId = '';
            resetArmSignals();
            renderQueue(item.id);
            toast('error', `后续消息发送失败：${item.error}`);
            return;
        }
    }

    armed = false;
    paused = false;
    processing = false;
    currentId = '';
    resetArmSignals();
    renderQueue(lastFocusedId);
}

function stopQueue() {
    armed = false;
    paused = false;
    processing = false;
    const current = queue.find(x => x.id === currentId && x.status === 'sending');
    if (current) current.status = 'pending';
    currentId = '';
    resetArmSignals();
    renderQueue(lastFocusedId);
    toast('info', '后续消息队列已停止，不会再自动发送下一条');
}

function registerManualReplyListener() {
    if (window.st_sequential_messages_generation_listener) return true;
    try {
        const markUserMessage = () => {
            if (!armed || processing || !waitingForManualReply) return;
            userMessageSeenAfterArm = true;
            lastTriggerReason = 'message_sent';
            updateStatusUi();
        };

        const markAiReply = (reason) => {
            if (!armed || paused || processing || !waitingForManualReply || !userMessageSeenAfterArm) return;
            aiReplySeenAfterArm = true;
            scheduleProcessAfterAiIdle(reason);
        };

        eventSource.on(event_types.MESSAGE_SENT, markUserMessage);
        eventSource.on(event_types.USER_MESSAGE_RENDERED, markUserMessage);
        eventSource.on(event_types.MESSAGE_RECEIVED, () => markAiReply('message_received'));
        eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, () => markAiReply('character_message_rendered'));
        eventSource.on(event_types.GENERATION_ENDED, () => {
            if (!armed || paused || processing) return;
            if (!hasPendingQueueItem()) {
                armed = false;
                resetArmSignals();
                renderQueue(lastFocusedId);
                return;
            }
            if (!waitingForManualReply || !userMessageSeenAfterArm) return;
            aiReplySeenAfterArm = true;
            scheduleProcessAfterAiIdle('generation_ended');
        });

        window.st_sequential_messages_generation_listener = true;
        return true;
    } catch (e) {
        console.warn('[Follow-up Queue] failed to register GENERATION_ENDED listener:', e);
        return false;
    }
}

function handleCardKeyNavigation(e) {
    const target = e.target;
    if (!(target instanceof HTMLTextAreaElement) || !target.classList.contains('mq_card_text')) return;
    lastEditorElement = target;

    const id = getCardIdFromElement(target);
    const index = queue.findIndex(x => x.id === id);

    if (isPlainEnterEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        lastEnterActionAt = Date.now();
        lastEnterActionKey = 'keydown';
        moveToNextCardById(id);
        return;
    }

    if (e.key === 'Backspace' && !String(target.value || '') && queue.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const focusTarget = queue[index - 1] || queue[index + 1];
        queue.splice(index, 1);
        saveDraft();
        renderQueue(focusTarget?.id || '');
    }
}

function jumpToNextCardFromTextarea(target, source = 'jump') {
    lastEditorElement = target;
    const id = getCardIdFromElement(target);
    const item = queue.find(x => x.id === id);
    if (item) {
        item.text = String(target.value || '').replace(/\n+$/g, '');
        target.value = item.text;
    }

    lastEnterActionAt = Date.now();
    lastEnterActionKey = source;
    moveToNextCardById(id);
}

function handleCardBeforeInput(e) {
    const target = e.target;
    if (!(target instanceof HTMLTextAreaElement) || !target.classList.contains('mq_card_text')) return;
    lastEditorElement = target;
    if (e.inputType !== 'insertLineBreak') return;
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    jumpToNextCardFromTextarea(target, 'beforeinput');
}

function handleCardKeyUpFallback(e) {
    const now = Date.now();
    if (!isPlainEnterEvent(e) || !isPanelOpen()) return;
    if (lastEnterActionKey === 'keydown' && now - lastEnterActionAt < 250) {
        return;
    }

    const target = e.target;
    let textarea = null;

    if (target instanceof HTMLTextAreaElement && target.classList.contains('mq_card_text')) {
        textarea = target;
    } else if (target === document.body || target === document || target === window || target instanceof HTMLElement) {
        if (now - lastEditorBlurAt >= 900) {
            return;
        }
        textarea = lastEditorElement;
        if (!(textarea instanceof HTMLTextAreaElement) || !textarea.isConnected) {
            textarea = document.querySelector(`#mq_cards .mq_card[data-id="${CSS.escape(lastFocusedId)}"] .mq_card_text`);
        }
    }

    if (!(textarea instanceof HTMLTextAreaElement)) {
        return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    jumpToNextCardFromTextarea(textarea, 'keyup');
}

function bindPanelEvents() {
    $('#mq_close').on('click', () => $('#mq_panel').addClass('displayNone'));
    $('#mq_arm').on('click', armQueue);
    $('#mq_pause').on('click', () => {
        if (!armed) return;
        paused = true;
        renderQueue(lastFocusedId);
        toast('info', '已暂停：当前回复结束后不会继续发送下一条，点“继续”恢复');
    });
    $('#mq_resume').on('click', () => {
        if (!armed) return;
        paused = false;
        renderQueue(lastFocusedId);
        toast('info', '已继续');
        if (processing) return;
    });
    $('#mq_stop').on('click', stopQueue);
    $('#mq_add').on('click', () => {
        syncCardsToQueue();
        const last = queue[queue.length - 1];
        addCardAfter(last?.id || '');
    });
    $('#mq_reset_done').on('click', resetDoneToPending);
    $('#mq_import_bulk').on('click', importBulkText);
    $('#mq_toggle_bulk').on('click', () => $('#mq_bulk').toggleClass('displayNone'));
    $('#mq_clear').on('click', () => {
        if (armed && !window.confirm('队列正在启用，确定清空并停止吗？')) return;
        armed = false;
        paused = false;
        processing = false;
        currentId = '';
        queue = [{ id: uid(), text: '', status: 'pending' }];
        saveDraft();
        renderQueue(queue[0].id);
    });

    $('#mq_cards').on('focus', '.mq_card_text', function () {
        lastFocusedId = String($(this).closest('.mq_card').attr('data-id') || '');
        lastEditorFocusAt = Date.now();
        lastEditorElement = this;
    });

    $('#mq_cards').on('focusout', '.mq_card_text', function () {
        lastFocusedId = String($(this).closest('.mq_card').attr('data-id') || lastFocusedId || '');
        lastEditorBlurAt = Date.now();
        lastEditorElement = this;
    });

    $('#mq_cards').on('input', '.mq_card_text', function () {
        lastEditorInputAt = Date.now();
        lastEditorElement = this;
        const id = String($(this).closest('.mq_card').attr('data-id') || '');
        const item = queue.find(x => x.id === id);
        if (!item) return;
        let value = String($(this).val() || '');
        if (value.endsWith('\n')) {
            value = value.replace(/\n+$/g, '');
            $(this).val(value);
            item.text = value;
            saveDraft();
            jumpToNextCardFromTextarea(this);
            return;
        }
        item.text = value;
        if (item.status === 'error' || item.status === 'done') {
            item.status = 'pending';
            item.error = '';
        }
        saveDraft();
        updateStatusUi();
    });

    $('#mq_cards').on('keydown', '.mq_card_text', function (e) {
        const id = String($(this).closest('.mq_card').attr('data-id') || '');
        const index = queue.findIndex(x => x.id === id);

        if (isPlainEnterEvent(e)) {
            e.preventDefault();
            e.stopPropagation();
            lastEnterActionAt = Date.now();
            lastEnterActionKey = 'keydown';
            moveToNextCardById(id);
            return;
        }

        if (e.key === 'Backspace' && !String($(this).val() || '') && queue.length > 1) {
            e.preventDefault();
            const focusTarget = queue[index - 1] || queue[index + 1];
            queue.splice(index, 1);
            saveDraft();
            renderQueue(focusTarget?.id || '');
        }
    });

    if (!window.st_sequential_messages_key_capture) {
        window.addEventListener('keydown', handleCardKeyNavigation, true);
        document.addEventListener('keydown', handleCardKeyNavigation, true);
        window.addEventListener('beforeinput', handleCardBeforeInput, true);
        document.addEventListener('beforeinput', handleCardBeforeInput, true);
        window.addEventListener('keyup', handleCardKeyUpFallback, true);
        document.addEventListener('keyup', handleCardKeyUpFallback, true);
        window.st_sequential_messages_key_capture = true;
    }

    $('#mq_cards').on('click', '.mq_delete', function () {
        const id = String($(this).closest('.mq_card').attr('data-id') || '');
        const index = queue.findIndex(x => x.id === id);
        if (index === -1) return;
        if (queue[index].status === 'sending') {
            toast('warning', '当前正在发送的消息不能删除');
            return;
        }
        const focusTarget = queue[index + 1] || queue[index - 1];
        queue.splice(index, 1);
        normalizeQueue();
        saveDraft();
        renderQueue(focusTarget?.id || queue[0]?.id || '');
    });

    $('#mq_cards').on('click', '.mq_next', function () {
        const id = String($(this).closest('.mq_card').attr('data-id') || '');
        syncCardsToQueue();
        const index = queue.findIndex(x => x.id === id);
        const next = queue[index + 1];
        if (next) {
            focusCard(next.id);
        } else {
            addCardAfter(id);
        }
    });

    $('#mq_cards').on('click', '.mq_duplicate', function () {
        const id = String($(this).closest('.mq_card').attr('data-id') || '');
        const item = queue.find(x => x.id === id);
        if (!item) return;
        addCardAfter(id, item.text || '');
    });

    $('#mq_cards').on('click', '.mq_move_up, .mq_move_down', function () {
        const id = String($(this).closest('.mq_card').attr('data-id') || '');
        const index = queue.findIndex(x => x.id === id);
        if (index === -1) return;
        const delta = $(this).hasClass('mq_move_up') ? -1 : 1;
        const target = index + delta;
        if (target < 0 || target >= queue.length) return;
        const [item] = queue.splice(index, 1);
        queue.splice(target, 0, item);
        saveDraft();
        renderQueue(id);
    });
}

function buildPanel() {
    if ($('#mq_panel').length) return;

    const html = `
        <div id="mq_panel" class="mq_panel displayNone">
            <div class="mq_header">
                <div>
                    <div class="mq_title"><i class="fa-solid fa-route"></i> 后续消息队列</div>
                    <div class="mq_subtitle">先写后续消息，再启用等待；你手动发第一条后自动接力。</div>
                </div>
                <button id="mq_close" class="menu_button mq_icon_btn" type="button" title="关闭"><i class="fa-solid fa-xmark"></i></button>
            </div>

            <div class="mq_steps">
                <div><b>1</b><span>写第二条、第三条</span></div>
                <div><b>2</b><span>点启用等待</span></div>
                <div><b>3</b><span>你手动发第一条</span></div>
                <div><b>4</b><span>AI 回完自动续发</span></div>
            </div>

            <div class="mq_toolbar">
                <button id="mq_add" class="menu_button" type="button"><i class="fa-solid fa-plus"></i> 新增一条</button>
                <button id="mq_toggle_bulk" class="menu_button" type="button"><i class="fa-solid fa-paste"></i> 批量粘贴</button>
                <button id="mq_reset_done" class="menu_button" type="button"><i class="fa-solid fa-rotate-left"></i> 重置完成</button>
                <button id="mq_clear" class="menu_button" type="button"><i class="fa-solid fa-trash"></i> 清空</button>
            </div>

            <div id="mq_bulk" class="mq_bulk displayNone">
                <div class="mq_hint">批量导入：默认一行一条；如果某条消息本身需要多行，用单独一行 <code>---</code> 分隔。</div>
                <textarea id="mq_bulk_text" class="text_pole textarea_compact" rows="5" placeholder="第二条消息&#10;第三条消息&#10;---&#10;这是一条多行消息的第一行&#10;这是一条多行消息的第二行"></textarea>
                <button id="mq_import_bulk" class="menu_button" type="button"><i class="fa-solid fa-file-import"></i> 从文本导入</button>
            </div>

            <div id="mq_cards" class="mq_cards"></div>

            <div class="mq_footer">
                <div>
                    <div id="mq_state_pill" class="mq_state_pill">未启用</div>
                    <div id="mq_status" class="mq_status">总数 0｜完成 0｜发送中 0｜等待 0｜失败 0</div>
                </div>
                <div class="mq_run_controls">
                    <button id="mq_arm" class="menu_button mq_primary" type="button"><i class="fa-solid fa-ear-listen"></i> 启用等待</button>
                    <button id="mq_pause" class="menu_button" type="button"><i class="fa-solid fa-pause"></i> 暂停</button>
                    <button id="mq_resume" class="menu_button" type="button"><i class="fa-solid fa-forward"></i> 继续</button>
                    <button id="mq_stop" class="menu_button" type="button"><i class="fa-solid fa-stop"></i> 停止</button>
                </div>
            </div>
        </div>`;

    $('body').append(html);
    loadDraft();
    bindPanelEvents();
    renderQueue(queue[0]?.id || '');
}

function openPanel() {
    buildPanel();
    $('#mq_panel').removeClass('displayNone');
    const targetId = lastFocusedId || queue[0]?.id || '';
    renderQueue(targetId);
}

function injectButton() {
    if ($('#mq_open_button').length) return true;

    const $send = getSendButton();
    if (!$send.length) return false;

    const $button = $('<button id="mq_open_button" type="button" class="menu_button" title="后续消息队列：AI 回复完后自动发送预设后续消息"><i class="fa-solid fa-route"></i></button>');
    $button.on('click', openPanel);

    $send.before($button);
    return true;
}

function init() {
    if (window.st_sequential_messages_loaded) return;
    window.st_sequential_messages_loaded = true;

    buildPanel();
    registerManualReplyListener();

    if (!injectButton()) {
        const timer = setInterval(() => {
            if (injectButton()) clearInterval(timer);
        }, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }

    console.log('[Follow-up Queue] loaded');
}

jQuery(() => {
    try {
        if (event_types.APP_READY) {
            eventSource.once(event_types.APP_READY, init);
        }
    } catch {}
    setTimeout(init, 1200);
});
