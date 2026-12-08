"use strict";

// Dil bazlı hazır kalıplar ve kart üretimi.
// --- Hazır Kalıplar: cevap diline göre sık cümleler (okunuşları buyedektir.py'nin
// _normalize_turkish_pronunciation motorundan üretildi -> uygulamayla tutarlı) ---
const QUICK_PHRASES = {
"ja":[{"tr":"Merhaba","t":"こんにちは","o":"konniçiva"},{"tr":"Teşekkür ederim","t":"ありがとうございます","o":"arigatoo gozaimas"},{"tr":"Evet","t":"はい","o":"hai"},{"tr":"Hayır","t":"いいえ","o":"iie"},{"tr":"Anlamadım","t":"わかりません","o":"vakarimasen"},{"tr":"Tekrar eder misin?","t":"もう一度お願いします","o":"moo içido onegaişimas"},{"tr":"Biraz yavaş konuşur musun?","t":"ゆっくり話してください","o":"yukkuri hanaşite kudasai"},{"tr":"Bir saniye lütfen","t":"ちょっと待ってください","o":"çotto matte kudasai"},{"tr":"Memnun oldum","t":"はじめまして","o":"hacimemaşte"},{"tr":"Affedersiniz","t":"すみません","o":"sumimasen"},{"tr":"Nasılsın?","t":"元気ですか？","o":"genki-des-ka"},{"tr":"İyiyim, ya sen?","t":"元気です、あなたは？","o":"genki-des, anata-va"},{"tr":"Adın ne?","t":"お名前は？","o":"onamae-va"},{"tr":"Nerelisin?","t":"どこから来ましたか？","o":"doko kara kimaşta-ka"},{"tr":"Rica ederim","t":"どういたしまして","o":"dooitaşimaşte"},{"tr":"Görüşürüz","t":"またね","o":"mata-ne"},{"tr":"Tamam","t":"大丈夫です","o":"daicoobu-des"},{"tr":"Yardım eder misin?","t":"手伝ってくれますか？","o":"tetsudatte kuremas-ka"}],
"en":[{"tr":"Merhaba","t":"Hello","o":"helov"},{"tr":"Teşekkür ederim","t":"Thank you","o":"tenk yu"},{"tr":"Evet","t":"Yes","o":"yes"},{"tr":"Hayır","t":"No","o":"nov"},{"tr":"Anlamadım","t":"I don't understand","o":"ay dont andırstend"},{"tr":"Tekrar eder misin?","t":"Can you repeat that?","o":"ken yu ripiit dat"},{"tr":"Biraz yavaş konuşur musun?","t":"Can you speak slowly?","o":"ken yu spiik slovli"},{"tr":"Bir saniye lütfen","t":"One moment please","o":"van moment pliiz"},{"tr":"Memnun oldum","t":"Nice to meet you","o":"nays tu miit yu"},{"tr":"Affedersiniz","t":"Excuse me","o":"ikskyuz mi"},{"tr":"Nasılsın?","t":"How are you?","o":"hav ar yu"},{"tr":"İyiyim, ya sen?","t":"I'm good, and you?","o":"aym gud end yu"},{"tr":"Adın ne?","t":"What's your name?","o":"vats yor neym"},{"tr":"Nerelisin?","t":"Where are you from?","o":"ver ar yu from"},{"tr":"Rica ederim","t":"You're welcome","o":"yor velkım"},{"tr":"Görüşürüz","t":"See you","o":"sii yu"},{"tr":"Tamam","t":"OK","o":"okey"},{"tr":"Yardım eder misin?","t":"Can you help me?","o":"ken yu help mi"}],
"es":[{"tr":"Merhaba","t":"Hola","o":"ola"},{"tr":"Teşekkür ederim","t":"Gracias","o":"grasyas"},{"tr":"Evet","t":"Sí","o":"si"},{"tr":"Hayır","t":"No","o":"no"},{"tr":"Anlamadım","t":"No entiendo","o":"no entiendo"},{"tr":"Tekrar eder misin?","t":"¿Puedes repetir?","o":"puedes repetir"},{"tr":"Biraz yavaş konuşur musun?","t":"¿Puedes hablar más despacio?","o":"puedes ablar mas despasio"},{"tr":"Bir saniye lütfen","t":"Un momento por favor","o":"un momento por favor"},{"tr":"Memnun oldum","t":"Mucho gusto","o":"muço gusto"},{"tr":"Affedersiniz","t":"Perdón","o":"perdon"},{"tr":"Nasılsın?","t":"¿Cómo estás?","o":"komo estas"},{"tr":"İyiyim, ya sen?","t":"Bien, ¿y tú?","o":"bien y tu"},{"tr":"Adın ne?","t":"¿Cómo te llamas?","o":"komo te yamas"},{"tr":"Nerelisin?","t":"¿De dónde eres?","o":"de donde eres"},{"tr":"Rica ederim","t":"De nada","o":"de nada"},{"tr":"Görüşürüz","t":"Hasta luego","o":"asta luego"},{"tr":"Tamam","t":"Vale","o":"vale"},{"tr":"Yardım eder misin?","t":"¿Puedes ayudarme?","o":"puedes ayudarme"}],
"de":[{"tr":"Merhaba","t":"Hallo","o":"hallo"},{"tr":"Teşekkür ederim","t":"Danke schön","o":"danke şön"},{"tr":"Evet","t":"Ja","o":"ya"},{"tr":"Hayır","t":"Nein","o":"nayn"},{"tr":"Anlamadım","t":"Ich verstehe nicht","o":"ih ferstehe niht"},{"tr":"Tekrar eder misin?","t":"Kannst du das wiederholen?","o":"kannst du das viderholen"},{"tr":"Biraz yavaş konuşur musun?","t":"Kannst du langsamer sprechen?","o":"kannst du langsamer şprehen"},{"tr":"Bir saniye lütfen","t":"Einen Moment bitte","o":"aynen moment bitte"},{"tr":"Memnun oldum","t":"Freut mich","o":"froyt mih"},{"tr":"Affedersiniz","t":"Entschuldigung","o":"entşuldigung"},{"tr":"Nasılsın?","t":"Wie geht's?","o":"vi gehts"},{"tr":"İyiyim, ya sen?","t":"Gut, und dir?","o":"gut und dir"},{"tr":"Adın ne?","t":"Wie heißt du?","o":"vi haysst du"},{"tr":"Nerelisin?","t":"Woher kommst du?","o":"voher kommst du"},{"tr":"Rica ederim","t":"Gern geschehen","o":"gern geşehen"},{"tr":"Görüşürüz","t":"Bis später","o":"bis şpeter"},{"tr":"Tamam","t":"Okay","o":"okay"},{"tr":"Yardım eder misin?","t":"Kannst du mir helfen?","o":"kannst du mir helfen"}],
"fr":[{"tr":"Merhaba","t":"Bonjour","o":"bonjur"},{"tr":"Teşekkür ederim","t":"Merci","o":"mersi"},{"tr":"Evet","t":"Oui","o":"vi"},{"tr":"Hayır","t":"Non","o":"non"},{"tr":"Anlamadım","t":"Je ne comprends pas","o":"jö nö kompron pa"},{"tr":"Tekrar eder misin?","t":"Tu peux répéter?","o":"tü pö repete"},{"tr":"Biraz yavaş konuşur musun?","t":"Tu peux parler lentement?","o":"tü pö parle lantman"},{"tr":"Bir saniye lütfen","t":"Un moment, s’il te plaît","o":"an moman sil tö ple"},{"tr":"Memnun oldum","t":"Enchanté","o":"anşante"},{"tr":"Affedersiniz","t":"Excuse-moi","o":"eksküz mua"},{"tr":"Nasılsın?","t":"Ça va?","o":"sa va"},{"tr":"İyiyim, ya sen?","t":"Bien, et toi?","o":"byan e tua"},{"tr":"Adın ne?","t":"Comment tu t'appelles?","o":"koman tü tapel"},{"tr":"Nerelisin?","t":"Tu viens d'où?","o":"tü vyan du"},{"tr":"Rica ederim","t":"De rien","o":"dö ryan"},{"tr":"Görüşürüz","t":"À bientôt","o":"a byanto"},{"tr":"Tamam","t":"D'accord","o":"dakor"},{"tr":"Yardım eder misin?","t":"Tu peux m'aider?","o":"tü pö mede"}],
"it":[{"tr":"Merhaba","t":"Ciao","o":"çao"},{"tr":"Teşekkür ederim","t":"Grazie","o":"gratsie"},{"tr":"Evet","t":"Sì","o":"si"},{"tr":"Hayır","t":"No","o":"no"},{"tr":"Anlamadım","t":"Non capisco","o":"non kapisko"},{"tr":"Tekrar eder misin?","t":"Puoi ripetere?","o":"puoi ripetere"},{"tr":"Biraz yavaş konuşur musun?","t":"Puoi parlare più lentamente?","o":"puoi parlare piu lentamente"},{"tr":"Bir saniye lütfen","t":"Un momento per favore","o":"un momento per favore"},{"tr":"Memnun oldum","t":"Piacere","o":"piaçere"},{"tr":"Affedersiniz","t":"Scusa","o":"skusa"},{"tr":"Nasılsın?","t":"Come stai?","o":"kome stai"},{"tr":"İyiyim, ya sen?","t":"Bene, e tu?","o":"bene e tu"},{"tr":"Adın ne?","t":"Come ti chiami?","o":"kome ti kiami"},{"tr":"Nerelisin?","t":"Di dove sei?","o":"di dove sei"},{"tr":"Rica ederim","t":"Prego","o":"prego"},{"tr":"Görüşürüz","t":"A presto","o":"a presto"},{"tr":"Tamam","t":"Va bene","o":"va bene"},{"tr":"Yardım eder misin?","t":"Puoi aiutarmi?","o":"puoi aiutarmi"}],
"pt":[{"tr":"Merhaba","t":"Olá","o":"ola"},{"tr":"Teşekkür ederim","t":"Obrigado","o":"obrigado"},{"tr":"Evet","t":"Sim","o":"sim"},{"tr":"Hayır","t":"Não","o":"nao"},{"tr":"Anlamadım","t":"Não entendo","o":"nao entendo"},{"tr":"Tekrar eder misin?","t":"Pode repetir?","o":"pode repetir"},{"tr":"Biraz yavaş konuşur musun?","t":"Pode falar devagar?","o":"pode falar devagar"},{"tr":"Bir saniye lütfen","t":"Um momento por favor","o":"um momento por favor"},{"tr":"Memnun oldum","t":"Prazer","o":"prazer"},{"tr":"Affedersiniz","t":"Desculpe","o":"deskulpe"},{"tr":"Nasılsın?","t":"Como está?","o":"komo esta"},{"tr":"İyiyim, ya sen?","t":"Bem, e você?","o":"bem e vose"},{"tr":"Adın ne?","t":"Como se chama?","o":"komo se şama"},{"tr":"Nerelisin?","t":"De onde é?","o":"de onde e"},{"tr":"Rica ederim","t":"De nada","o":"de nada"},{"tr":"Görüşürüz","t":"Até logo","o":"ate logo"},{"tr":"Tamam","t":"Está bem","o":"esta bem"},{"tr":"Yardım eder misin?","t":"Pode me ajudar?","o":"pode me ajudar"}],
"ru":[{"tr":"Merhaba","t":"Здравствуйте","o":"zdrastvuyte"},{"tr":"Teşekkür ederim","t":"Спасибо","o":"spasiba"},{"tr":"Evet","t":"Да","o":"da"},{"tr":"Hayır","t":"Нет","o":"nyet"},{"tr":"Anlamadım","t":"Я не понимаю","o":"ya nye panimayu"},{"tr":"Tekrar eder misin?","t":"Повторите, пожалуйста","o":"paftarite pajalsta"},{"tr":"Biraz yavaş konuşur musun?","t":"Говорите медленнее, пожалуйста","o":"gavarite myedlenneye pajalsta"},{"tr":"Bir saniye lütfen","t":"Одну минуту","o":"adnu minutu"},{"tr":"Memnun oldum","t":"Очень приятно","o":"oçin priyatna"},{"tr":"Affedersiniz","t":"Извините","o":"izvinite"},{"tr":"Nasılsın?","t":"Как дела?","o":"kak dela"},{"tr":"İyiyim, ya sen?","t":"Хорошо, а у тебя?","o":"haraşo a u tebya"},{"tr":"Adın ne?","t":"Как тебя зовут?","o":"kak tebya zavut"},{"tr":"Nerelisin?","t":"Откуда ты?","o":"atkuda tı"},{"tr":"Rica ederim","t":"Пожалуйста","o":"pajalsta"},{"tr":"Görüşürüz","t":"До свидания","o":"da svidaniya"},{"tr":"Tamam","t":"Хорошо","o":"haraşo"},{"tr":"Yardım eder misin?","t":"Можешь помочь?","o":"mojeş pamoç"}],
"ko":[{"tr":"Merhaba","t":"안녕하세요","o":"annyonghaseyo"},{"tr":"Teşekkür ederim","t":"감사합니다","o":"kamsahamnida"},{"tr":"Evet","t":"네","o":"ne"},{"tr":"Hayır","t":"아니요","o":"aniyo"},{"tr":"Anlamadım","t":"이해하지 못했어요","o":"ihehaci mothessoyo"},{"tr":"Tekrar eder misin?","t":"다시 말해 주세요","o":"dasi malhe cuseyo"},{"tr":"Biraz yavaş konuşur musun?","t":"천천히 말해 주세요","o":"çonçonhi malhe cuseyo"},{"tr":"Bir saniye lütfen","t":"잠시만요","o":"camsimanyo"},{"tr":"Memnun oldum","t":"반갑습니다","o":"bangapsımnida"},{"tr":"Affedersiniz","t":"실례합니다","o":"sillyehamnida"},{"tr":"Nasılsın?","t":"어떻게 지내세요?","o":"ottoke cineseyo"},{"tr":"İyiyim, ya sen?","t":"잘 지내요","o":"cal cineyo"},{"tr":"Adın ne?","t":"이름이 뭐예요?","o":"irımi muoyeyo"},{"tr":"Nerelisin?","t":"어디에서 왔어요?","o":"odieso vassoyo"},{"tr":"Rica ederim","t":"천만에요","o":"çonmaneyo"},{"tr":"Görüşürüz","t":"또 봐요","o":"tto buayo"},{"tr":"Tamam","t":"네, 좋아요","o":"ne, coayo"},{"tr":"Yardım eder misin?","t":"도와줄 수 있어요?","o":"dovacul su issoyo"}],
"zh":[{"tr":"Merhaba","t":"你好","o":"ni hao"},{"tr":"Teşekkür ederim","t":"谢谢","o":"şie şie"},{"tr":"Evet","t":"是","o":"şı"},{"tr":"Hayır","t":"不是","o":"bu şı"},{"tr":"Anlamadım","t":"我不明白","o":"vo bu mingbay"},{"tr":"Tekrar eder misin?","t":"请再说一遍","o":"çing dzay şuo yibyen"},{"tr":"Biraz yavaş konuşur musun?","t":"请说慢一点","o":"çing şuo man yidyen"},{"tr":"Bir saniye lütfen","t":"请稍等","o":"çing şao dıng"},{"tr":"Memnun oldum","t":"很高兴认识你","o":"hın gaoşing rınşı ni"},{"tr":"Affedersiniz","t":"对不起","o":"duy bu çi"},{"tr":"Nasılsın?","t":"你好吗？","o":"ni hao ma"},{"tr":"İyiyim, ya sen?","t":"我很好，你呢？","o":"vo hın hao, ni nı"},{"tr":"Adın ne?","t":"你叫什么名字？","o":"ni cyao şınme mingdzı"},{"tr":"Nerelisin?","t":"你是哪里人？","o":"ni şı nali rın"},{"tr":"Rica ederim","t":"不客气","o":"bu kıçi"},{"tr":"Görüşürüz","t":"再见","o":"dzaycyen"},{"tr":"Tamam","t":"好的","o":"hao dı"},{"tr":"Yardım eder misin?","t":"你能帮我吗？","o":"ni nıng bang vo ma"}],
"ar":[{"tr":"Merhaba","t":"مرحبا","o":"marhaba"},{"tr":"Teşekkür ederim","t":"شكرا","o":"şukran"},{"tr":"Evet","t":"نعم","o":"naam"},{"tr":"Hayır","t":"لا","o":"la"},{"tr":"Anlamadım","t":"لا أفهم","o":"la afham"},{"tr":"Tekrar eder misin?","t":"ممكن تعيد؟","o":"mumkin tiid"},{"tr":"Biraz yavaş konuşur musun?","t":"احكي شوي شوي","o":"ihki şvay şvay"},{"tr":"Bir saniye lütfen","t":"لحظة من فضلك","o":"lahza min fadlak"},{"tr":"Memnun oldum","t":"تشرفنا","o":"taşarrafna"},{"tr":"Affedersiniz","t":"عفوا","o":"afvan"},{"tr":"Nasılsın?","t":"كيف حالك؟","o":"kif halak"},{"tr":"İyiyim, ya sen?","t":"بخير، وأنت؟","o":"biheyr, vinta"},{"tr":"Adın ne?","t":"ما اسمك؟","o":"ma ismak"},{"tr":"Nerelisin?","t":"من أين أنت؟","o":"min eyn inta"},{"tr":"Rica ederim","t":"العفو","o":"al afv"},{"tr":"Görüşürüz","t":"مع السلامة","o":"maa salama"},{"tr":"Tamam","t":"تمام","o":"tamam"},{"tr":"Yardım eder misin?","t":"ممكن تساعدني؟","o":"mumkin tsaidni"}]
};
function renderQuickPhrases() {
    const list = document.getElementById('quickPhrasesList');
    if (!list) return;
    const sel = document.getElementById('aiTargetLang');
    const lang = sel ? sel.value : '';
    const langLabelEl = document.getElementById('quickPhrasesLang');
    if (langLabelEl) langLabelEl.textContent = sel ? '(' + (sel.options[sel.selectedIndex]?.textContent || lang) + ')' : '';
    const phrases = quickPhrasesFor(lang);
    // Panel acikken cevap dili degistiyse "Benim cümlelerim" de yeni dile gore dolar.
    if (document.getElementById('quickPhrasesPanel')?.open && _saidPhrasesLang !== lang) loadSaidPhrases();
    if (!phrases || !phrases.length) {
        list.innerHTML = `<div style="font-size:12px; color:var(--text-muted); padding:4px 0;">Bu cevap dili için hazır kalıp yok. Mevcut: Japonca, İngilizce, İspanyolca, Almanca, Fransızca, İtalyanca, Portekizce, Rusça, Korece, Çince, Arapça.</div>`;
        return;
    }
    list.innerHTML = phrases.map((p, index) => `
        <button type="button" class="quick-phrase-choice" data-on-click="chooseQuickPhrase(${index})">${escapeHtml(p.tr)}</button>
    `).join('');
}

// Hazır okunuşları ortak okuma yüzeyine taşır; ağ isteği oluşturmaz.
function chooseQuickPhrase(index) {
    const lang = document.getElementById('aiTargetLang').value;
    const phrase = quickPhrasesFor(lang)[index];
    if (!phrase) return;
    selectReplyTarget('quick-phrase', phrase.tr, true);
    renderReplyCockpit('quick-phrase', [{translation:phrase.t, turkish:phrase.tr, romanized:phrase.o}], lang, getSelectedTargetLanguageLabel(), false);
    document.getElementById('quickPhrasesPanel').open = false;
    document.querySelector('#replyCockpitOptions .reply-read-button')?.focus({preventScroll:true});
}

// --- Kullanici kalipları: sabit QUICK_PHRASES'a dokunulmaz; "Benim
// cümlelerim"den eklenenler localStorage'da dil basina {tr, t, o} tutulur ve
// hazir kaliplarin ardinda ayni bicimde gosterilir. ---
const USER_PHRASES_KEY = 'userQuickPhrasesV1';
const USER_PHRASES_MAX = 30;

function loadUserPhrases() {
    try {
        const data = JSON.parse(whisperStorage.getItem(USER_PHRASES_KEY) || '{}');
        return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (_) { return {}; }
}

function quickPhrasesFor(lang) {
    const own = loadUserPhrases()[lang];
    const valid = Array.isArray(own) ? own.filter(p => p && typeof p.t === 'string' && p.t.trim()
        && typeof p.tr === 'string' && typeof p.o === 'string') : [];
    return [...(QUICK_PHRASES[lang] || []), ...valid];
}

// "Benim cümlelerim": "Söyledim" ile onaylanan cumleler backend'den gelir.
let _saidPhrases = [];
let _saidPhrasesLang = '';
let _saidPhrasesGeneration = 0;

function loadSaidPhrasesWhenOpen(element) {
    if (element.open) loadSaidPhrases();
}

async function loadSaidPhrases() {
    const host = document.getElementById('saidPhrasesList');
    if (!host) return;
    const lang = document.getElementById('aiTargetLang')?.value || '';
    const generation = ++_saidPhrasesGeneration;
    _saidPhrases = [];
    _saidPhrasesLang = lang;
    if (!lang || lang === 'auto') {
        host.textContent = 'Cümlelerini görmek için cevap dilini seç.';
        return;
    }
    host.textContent = 'Yükleniyor…';
    try {
        const response = await fetch('/api/said_phrases?lang=' + encodeURIComponent(lang) + '&limit=10');
        const data = await response.json().catch(() => ({}));
        if (generation !== _saidPhrasesGeneration) return;
        if (!response.ok || !data.success || !Array.isArray(data.phrases)) throw new Error('liste alınamadı');
        _saidPhrases = data.phrases.filter(p => p && typeof p.text === 'string' && p.text.trim()).slice(0, 10);
    } catch (_) {
        if (generation === _saidPhrasesGeneration) host.textContent = 'Cümlelerin alınamadı. Paneli kapatıp açarak tekrar dene.';
        return;
    }
    if (!_saidPhrases.length) {
        host.textContent = 'Henüz yok. Bir cevabı söyledikten sonra “Söyledim” ile onayla.';
        return;
    }
    const saved = new Set(quickPhrasesFor(lang).map(p => p.t));
    host.innerHTML = _saidPhrases.map((p, index) => {
        const added = saved.has(p.text.trim());
        return `<div class="said-phrase-card">
            <div class="said-phrase-text" dir="auto">${escapeHtml(p.text)}</div>
            ${p.romanized ? `<div class="okunus-text">${escapeHtml(p.romanized)}</div>` : ''}
            ${p.turkish ? `<div class="said-phrase-meaning">${escapeHtml(p.turkish)}${Number(p.count) > 1 ? ` · ${Math.floor(Number(p.count))}×` : ''}</div>` : ''}
            <button type="button" class="quick-phrase-choice" ${added ? 'disabled' : ''} data-on-click="addSaidPhrase(${index}, this)">${added ? '✓ Kalıplarda' : '📌 Kalıplara ekle'}</button>
        </div>`;
    }).join('');
}

function addSaidPhrase(index, button) {
    const phrase = _saidPhrases[index];
    const lang = _saidPhrasesLang;
    if (!phrase || !lang) return;
    const entry = {tr: String(phrase.turkish || phrase.text).trim(), t: phrase.text.trim(), o: String(phrase.romanized || '').trim()};
    const all = loadUserPhrases();
    const list = Array.isArray(all[lang]) ? all[lang].filter(p => p && p.t !== entry.t) : [];
    list.push(entry);
    all[lang] = list.slice(-USER_PHRASES_MAX);
    whisperStorage.setItem(USER_PHRASES_KEY, JSON.stringify(all));
    if (button) { button.disabled = true; button.textContent = '✓ Kalıplarda'; }
    // Ayni dilde "Benim cümlelerim" yeniden cekilmez; yalniz hazir kalip dugmeleri tazelenir.
    renderQuickPhrases();
}
