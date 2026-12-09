/* Karşı tarafın "anlamadım / ne? / tekrar eder misin?" ifadesini tanır.
   Ana pencere ve overlay aynı listeyi ve aynı normalleştirmeyi kullanır.
   Sözleşme: window.isNotUnderstoodPhrase(text) -> boolean. Saf fonksiyon,
   DOM'a dokunmaz; Node'da vm ile sınanabilir. */
(function (root) {
    'use strict';

    // Tek kelimelik ya da çok anlamlı kalıplar ("Sorry." özür, "Come." gel,
    // "Comment" yorum...): YALNIZ soru işaretiyle eşleşir.
    const AMBIGUOUS = [
        'what', 'sorry', 'pardon', 'excuse me', 'huh',
        'que', 'como', 'perdon', 'o que',
        'was', 'nochmal',
        'quoi', 'comment',
        'cosa', 'come',
        'что', 'еще раз', 'ещё раз',
        'え', '何', 'なに',
        '什么',
        '뭐라고', '뭐라고요',
        'ماذا', 'عفوا',
        'ne', 'efendim'
    ];
    // Açık "anlamadım / tekrar et" cümleleri: işaretsiz de eşleşir.
    const EXPLICIT = [
        'come again', 'i dont understand', 'i didnt understand', 'i didnt get that',
        'can you repeat that', 'could you repeat that', 'say that again',
        'no entiendo', 'no te entiendo', 'puedes repetir', 'repite por favor',
        'wie bitte', 'ich verstehe nicht', 'ich habe das nicht verstanden',
        'je ne comprends pas', 'vous pouvez repeter', 'repetez',
        'non capisco', 'puoi ripetere',
        'nao entendi', 'pode repetir',
        'повторите', 'не понял', 'не поняла', 'не понимаю',
        'もう一度', 'もう一回', 'わかりません', 'もう一度お願いします',
        '再说一遍', '请再说一遍', '我不明白', '听不懂',
        '다시 말해 주세요', '못 알아들었어요',
        'لم افهم', 'ممكن تعيد',
        'anlamadim', 'tekrar eder misin', 'tekrar eder misiniz'
    ];
    const MAX_LENGTH = 60;
    const QUESTION_MARK = /[?？¿؟]/;

    // Tek normalleştirme: küçük harf, aksan/hareke atma, kesme işaretini
    // silme, kalan noktalamayı boşluğa çevirme (baş/son dahil), boşluk sadeleştirme.
    function normalize(value) {
        return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')
            .toLowerCase().replace(/ı/g, 'i').replace(/['’`´]/g, '')
            .replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    }

    const ambiguous = new Set(AMBIGUOUS.map(normalize));
    const explicit = new Set(EXPLICIT.map(normalize));

    function isNotUnderstoodPhrase(text) {
        const raw = String(text == null ? '' : text).trim();
        if (!raw || raw.length > MAX_LENGTH) return false;
        const key = normalize(raw);
        if (!key) return false;
        if (explicit.has(key)) return true;
        return ambiguous.has(key) && QUESTION_MARK.test(raw);
    }

    root.isNotUnderstoodPhrase = isNotUnderstoodPhrase;
})(typeof window !== 'undefined' ? window : globalThis);
