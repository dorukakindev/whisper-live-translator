'use strict';

// Gerçek görünüm fonksiyonlarını sentetik DOM ile, profil/ağ olmadan çalıştırır.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync('templates/index.html', 'utf8');
const liveFlow = fs.readFileSync('static/live-flow.js', 'utf8');
function between(source, from, to) {
    const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
    assert(start >= 0 && end > start, from);
    return source.slice(start, end);
}
class Element {
    constructor(tag = 'div', className = '') {
        this.tagName = tag; this.className = className; this.dataset = {}; this.children = [];
        this.hidden = false; this.style = {}; this._text = '';
        this.classList = {
            add: (...names) => {this.className = [...new Set([...this.className.split(' '), ...names])].join(' ').trim();},
            remove: (...names) => {this.className = this.className.split(' ').filter(n => !names.includes(n)).join(' ');},
            contains: name => this.className.split(' ').includes(name)
        };
    }
    set textContent(value) {this._text = String(value); this.children = [];}
    get textContent() {return this._text + this.children.map(c => c.textContent).join('');}
    get firstElementChild() {return this.children[0];}
    get firstChild() {return this.children[0] || null;}
    append(...children) {children.forEach(c => this.appendChild(c));}
    appendChild(child) {child.remove(); child.parentNode = this; this.children.push(child); return child;}
    insertBefore(child, before) {child.remove(); const i = this.children.indexOf(before); child.parentNode = this; this.children.splice(i < 0 ? this.children.length : i, 0, child);}
    after(child) {const p = this.parentNode; p.insertBefore(child, p.children[p.children.indexOf(this) + 1]);}
    remove() {if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null;}
    setAttribute(name, value) {this[name] = value; if (name === 'data-transcription-id') this.dataset.transcriptionId = value;}
    querySelectorAll(selector) {
        const match = node => selector.split(',').some(raw => {
            const s = raw.trim();
            if (s === '[data-speaker-id]') return node.dataset.speakerId != null;
            if (s === '.transcription-item[data-transcription-id]') return node.classList.contains('transcription-item') && node.dataset.transcriptionId != null;
            if (s === '[data-transcription-id]') return node.dataset.transcriptionId != null;
            if (s === 'span:last-child') return node.tagName === 'span' && node.parentNode.children.at(-1) === node;
            return s.startsWith('.') ? node.classList.contains(s.slice(1)) : node.tagName === s;
        });
        return this.children.flatMap(c => [...(match(c) ? [c] : []), ...c.querySelectorAll(selector)]);
    }
    querySelector(selector) {return this.querySelectorAll(selector)[0] || null;}
}
function world() {
    const list = new Element(), nodes = [];
    const document = {createElement: tag => new Element(tag), querySelectorAll: selector => list.querySelectorAll(selector),
        getElementById: id => id === 'transcriptionList' ? list : null};
    const ctx = vm.createContext({document, window: {_transcriptRevisions: {}}, speakers: {}, speakerColors: {}, nextColorIndex: 1,
        speakerDiarizationEnabled: true, transcriptionTexts: {}, renderSpeakerSummary() {},
        seenTranscriptionIds: new Set(), prunedTranscriptionId: -1, _clearedThroughId: -1,
        appendInlineTranslationToItem() {},
        preserveTranscriptPosition: fn => fn(), _backendInstanceId: 'fixture', _replyTargetId: null,
        dropTranscriptOwnership() {}, updateTranscriptTranslationStatus() {}});
    vm.runInContext(between(html, '        function updateSpeakersList(', '        function renderSpeakerSummary('), ctx);
    vm.runInContext(between(liveFlow, 'function transcriptNode(', '// Satir silindiginde'), ctx);
    vm.runInContext(between(liveFlow, 'function applyTranscriptCorrection(', 'async function saveTranscriptCorrection('), ctx);
    vm.runInContext(between(html, '        function addTranscription(', '        // Hızlı sıfırla'), ctx);
    function row(id, text, revision = 0) {
        const node = new Element('div', 'transcription-item');
        node.dataset.transcriptionId = String(id); node.dataset.revision = String(revision);
        const header = new Element('div', 'transcription-header'), time = new Element('span', 'transcription-time');
        time.textContent = '12:00'; header.append(time); node.append(header);
        const original = new Element('div', 'transcription-original'); original.textContent = text; node.append(original);
        list.append(node); nodes.push(node); ctx.transcriptionTexts[id] = text; ctx.window._transcriptRevisions[id] = revision;
        ctx.seenTranscriptionIds.add(String(id));
        return node;
    }
    return {ctx, list, row};
}
const turns = [
    {start: 0, end: 1, text: 'Merhaba.', speaker_id: '1', speaker_name: 'Ada'},
    {start: 1, end: 2, text: 'Selam!', speaker_id: '2', speaker_name: 'Bora'},
    {start: 2, end: 3, text: 'Tamam.', speaker_id: null, speaker_name: null},
    {start: 3, end: 4, text: 'Görüşürüz.', speaker_id: '1', speaker_name: 'Ada'}
];
const text = turns.map(t => t.text).join(' ');
const event = {id: 1, revision: 0, speaker_id: null, speaker_name: null, speaker_turns: turns};
let failures = 0;
function test(name, fn) {
    try {fn(); console.log('PASS', name);} catch (error) {failures++; console.error('FAIL', name, error.message);}
}
test('Çok sesli klip, tekrar eden kişi ve belirsiz bölüm metni ayrı gösterilir', () => {
    const w = world(), row = w.row(1, text);
    w.ctx.applySpeakerIdentification(event);
    const blocks = row.querySelectorAll('.speaker-turn');
    assert.strictEqual(blocks.length, 4);
    assert.strictEqual(blocks[0].querySelector('.speaker-label').textContent, 'Ada');
    assert.strictEqual(blocks[1].querySelector('.speaker-label').textContent, 'Bora');
    assert.strictEqual(blocks[2].querySelector('.speaker-label').textContent, 'Konuşmacı belirsiz');
    assert.strictEqual(row.dataset.speakerId, undefined);
    assert.strictEqual(row.querySelector('.transcription-original').hidden, true);
    assert.strictEqual(w.ctx.transcriptionTexts[1], text);
    assert.strictEqual(w.ctx.speakers['1'].count, 1);
    assert.strictEqual(w.ctx.speakers['2'].count, 1);
    assert.strictEqual(Object.keys(w.ctx.speakers).length, 2);
    w.ctx.applySpeakerIdentification(event);
    assert.strictEqual(w.ctx.speakers['1'].count, 1);
    assert.strictEqual(row.querySelectorAll('.speaker-turn').length, 4);
});
test('Eksik veya bozuk hizalama tam metni gizlemez ve yanlış konuşmacı atamaz', () => {
    for (const bad of [turns.slice(1), [{...turns[0], start: -1}, ...turns.slice(1)], [{...turns[0], end: NaN}, ...turns.slice(1)]]) {
        const w = world(), row = w.row(1, text);
        w.ctx.applySpeakerIdentification({...event, speaker_turns: bad});
        assert.strictEqual(row.querySelector('.transcription-original').hidden, false);
        assert.strictEqual(row.querySelector('.speaker-turns'), null);
        assert.strictEqual(row.dataset.speakerId, undefined);
    }
});
test('Silinen/budanan satır ve eski sürüm olayları sayaçları da değiştirmez', () => {
    const w = world(); w.row(1, 'Düzeltilmiş', 1);
    w.ctx.applySpeakerIdentification(event);
    w.ctx.applySpeakerIdentification({...event, id: 9, speaker_id: '9'});
    assert.strictEqual(Object.keys(w.ctx.speakers).length, 0);
});
test('Tek kişi geç olayı rozet ve kararlı rengi korur; tekrar olay sayılmaz', () => {
    const w = world(), a = w.row(1, 'Bir'), b = w.row(2, 'İki');
    const single = {id: 1, speaker_id: '1', speaker_name: 'Ada'};
    w.ctx.applySpeakerIdentification(single); w.ctx.applySpeakerIdentification(single);
    w.ctx.applySpeakerIdentification({...single, id: 2});
    assert.strictEqual(w.ctx.speakers['1'].count, 2);
    assert.strictEqual(a.querySelector('.speaker-badge').className, b.querySelector('.speaker-badge').className);
});
test('Yeniden adlandırma karma klipteki tüm adları güvenli metin olarak yeniler', () => {
    const w = world(), row = w.row(1, text);
    w.ctx.applySpeakerIdentification(event);
    w.ctx.applySpeakerName('1', '<img src=x onerror=alert(1)>');
    const names = row.querySelectorAll('[data-speaker-id]').filter(n => n.dataset.speakerId === '1');
    assert.strictEqual(names.length, 2);
    assert(names.every(n => n.querySelector('.speaker-label').textContent === '<img src=x onerror=alert(1)>'));
    assert.strictEqual(row.querySelectorAll('img').length, 0);
});
test('Düzeltme eski ses hizalamasını kaldırır ve güncel tam metni açar', () => {
    const w = world(), row = w.row(1, text);
    w.ctx.applySpeakerIdentification(event);
    w.ctx.applyTranscriptCorrection({id: 1, text: 'Düzeltilmiş metin', revision: 1});
    assert.strictEqual(row.querySelector('.speaker-turns'), null);
    assert.strictEqual(row.querySelector('.transcription-original').hidden, false);
    assert.strictEqual(row.querySelector('.transcription-original').textContent, 'Düzeltilmiş metin');
    w.ctx.applySpeakerIdentification(event);
    assert.strictEqual(row.querySelector('.speaker-turns'), null);
});
test('Görünen satırın yeniden bağlantı geçmişi kaçırılmış konuşmacı sonucunu tamamlar', () => {
    const w = world(), row = w.row(1, text);
    w.ctx.addTranscription({...event, text}, true);
    assert.strictEqual(row.querySelectorAll('.speaker-turn').length, 4);
    assert.strictEqual(row.querySelector('.transcription-original').hidden, true);
    assert.strictEqual(w.list.children.length, 1);
    w.ctx.addTranscription({...event, text}, true);
    assert.strictEqual(w.ctx.speakers['1'].count, 1);
    assert.strictEqual(w.ctx.speakers['2'].count, 1);
    const renamed = turns.map(turn => turn.speaker_id === '1' ? {...turn, speaker_name: 'Yeni ad'} : turn);
    w.ctx.addTranscription({...event, text, speaker_turns: renamed}, true);
    assert.strictEqual(w.ctx.speakers['1'].name, 'Yeni ad');
    assert(row.querySelectorAll('[data-speaker-id]').filter(n => n.dataset.speakerId === '1')
        .every(n => n.querySelector('.speaker-label').textContent === 'Yeni ad'));
    assert.strictEqual(w.ctx.speakers['1'].count, 1);
});
test('Eski geçmiş kaydı düzeltilmiş satırın metnini ve konuşmacısını geri alamaz', () => {
    const w = world(), row = w.row(1, 'Düzeltilmiş', 1);
    w.ctx.addTranscription({...event, text, translation: 'Eski çeviri'}, true);
    assert.strictEqual(w.ctx.transcriptionTexts[1], 'Düzeltilmiş');
    assert.strictEqual(row.querySelector('.speaker-turns'), null);
    assert.strictEqual(row.querySelector('.transcription-original').hidden, false);
    assert.strictEqual(Object.keys(w.ctx.speakers).length, 0);
});
test('Geç gelen geçmiş yanıtı istekten sonra güncellenen konuşmacı adını geri alamaz', () => {
    const w = world(), row = w.row(1, text);
    w.ctx.applySpeakerIdentification(event);
    const namesAtRequest = new Map(Object.entries(w.ctx.speakers).map(([id, speaker]) => [id, speaker.name]));
    w.ctx.applySpeakerName('1', 'Yeni ad');
    w.ctx.addTranscription({...event, text}, true, null, namesAtRequest);
    assert.strictEqual(w.ctx.speakers['1'].name, 'Yeni ad');
    assert(row.querySelectorAll('[data-speaker-id]').filter(n => n.dataset.speakerId === '1')
        .every(n => n.querySelector('.speaker-label').textContent === 'Yeni ad'));
    const missedRename = turns.map(turn => turn.speaker_id === '2' ? {...turn, speaker_name: 'Kaçırılmış ad'} : turn);
    w.ctx.addTranscription({...event, text, speaker_turns: missedRename}, true, null, namesAtRequest);
    assert.strictEqual(w.ctx.speakers['2'].name, 'Kaçırılmış ad');
    assert.strictEqual(w.ctx.speakers['1'].name, 'Yeni ad');
    assert.strictEqual(w.ctx.speakers['1'].count, 1);
});
if (failures) process.exitCode = 1;
