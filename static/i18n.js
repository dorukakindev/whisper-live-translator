"use strict";

// Arayüz çevirisi merkezi tutulur. Transkript, çeviri, okunuş ve kullanıcının
// kaydettiği cümleler ürün içeriğidir; bu katman onları değiştirmez.
(() => {
    const STORAGE_KEY = 'whisperUiLanguage';
    const DEFAULT_LANGUAGE = 'en';
    const supported = new Set(['en', 'tr']);

    const EN = Object.freeze({
        'Bu işlem geri alınamaz. Onaylamak için kutuya SİL yaz.': 'This cannot be undone. To confirm, type DELETE in the box.',
        'Verilerim nerede': 'Where is my data',
        'Dökümler, kalıp cümleleri ve konuşmacı adları bu bilgisayarda saklanır.': 'Transcripts, saved phrases and speaker names are stored on this computer.',
        'Veri konumlarını göster': 'Show data locations',
        'Tüm verilerimi sil': 'Delete all my data',
        'Tüm verilerim silinsin mi?': 'Delete all my data?',
        'Silinecekler:': 'Will be deleted:',
        'Döküm (konuşma kayıtları)': 'Transcripts (conversation records)',
        'Kalıp cümleleri ("Benim cümlelerim")': 'Saved phrases ("My sentences")',
        'Konuşmacı adları ve profilleri': 'Speaker names and profiles',
        'Bu bilgisayardaki kişisel not ve kendi kalıplarım': 'Personal note and my own phrases on this computer',
        'Silinmeyecekler: API anahtarları, ayarlar, modeller.': 'Will not be deleted: API keys, settings, models.',
        'Onay': 'Confirm',
        'Veri konumları alınamadı.': 'Could not get data locations.',
        'Veriler silinemedi. Tekrar dene.': 'Could not delete data. Try again.',
        'Sunucuya ulaşılamadı. Tekrar dene.': 'Could not reach the server. Try again.',
        'Verilerin silindi.': 'Your data was deleted.',

        // Backend (buyedektir.py) kullaniciya donen sabit hata/mesaj metinleri.
        'Geçersiz Host': 'Invalid host',
        'Çeviri sağlayıcısı DeepL değil': 'The translation provider is not DeepL',
        'DeepL API anahtarı yok': 'No DeepL API key',
        'Çevrimdışı modda DeepL kullanımı sorgulanmaz': 'DeepL usage is not queried in offline mode',
        'DeepL kullanım bilgisi alınamadı': 'Could not get DeepL usage information',
        'DeepL kullanım yanıtı okunamadı': 'Could not read the DeepL usage response',
        'Ses işlenemedi, yakalama durduruldu.': 'Audio could not be processed; capture stopped.',
        'token metin olmalı': 'token must be text',
        'api_key metin olmalı': 'api_key must be text',
        'filter_id gerekli': 'filter_id is required',
        'Yakalama durmuşken geri alınamaz; önce dinlemeyi başlatın.': 'Cannot restore while capture is stopped; start listening first.',
        'Kayıt bulunamadı veya artık geçerli değil': 'Record not found or no longer valid',
        'entries alanı gerekli': 'entries field is required',
        'text ve turkish metin olmalı': 'text and turkish must be text',
        'romanized metin olmalı': 'romanized must be text',
        'lang metin olmalı': 'lang must be text',
        'lang geçersiz': 'lang is invalid',
        'limit tam sayı olmalı': 'limit must be an integer',
        'text geçersiz': 'text is invalid',
        'text ya da all: true gerekli': 'text or all: true is required',
        'Kalıp deposu şu an okunamadı; hiçbir şey silinmedi. Biraz sonra yeniden deneyin.': 'The phrase store could not be read right now; nothing was deleted. Try again shortly.',
        'Kalıp deposu bozuktu ve kenara alındı; bu cümle silinmedi.': 'The phrase store was corrupt and set aside; this sentence was not deleted.',
        'Depo diske yazılamadı.': 'The store could not be written to disk.',
        'Metin 1-500 karakter olmalı': 'Text must be 1-500 characters',
        'target_lang metin olmalı': 'target_lang must be text',
        'Somut bir hedef dil seçin.': 'Choose a specific target language.',
        'Çeviri servisi yapılandırılmamış (API anahtarı yok).': 'The translation service is not configured (no API key).',
        'Çeviri sırasında hata oluştu.': 'An error occurred during translation.',
        'API key metin olmalı': 'API key must be text',
        'rephrase_of 1-500 karakterlik metin olmalı': 'rephrase_of must be text of 1-500 characters',
        'option_count 2 ya da 4 olmalı': 'option_count must be 2 or 4',
        'Geçersiz konuşma senaryosu': 'Invalid conversation scenario',
        'AI 30 saniyede yanıt vermedi. Lütfen tekrar deneyin.': 'The AI did not respond within 30 seconds. Please try again.',
        'Kalıp deposu bozuktu; kenara alındı ve sayaçlar yeniden başlatıldı.': 'The phrase store was corrupt; it was set aside and counters were reset.',
        'Kalıp deposu şu an okunamadı (dosya meşgul); sayaç güncellenmedi, sonra tekrar denenecek.': 'The phrase store could not be read right now (file busy); the counter was not updated and will be retried.',
        'Kalıp sayacı diske yazılamadı.': 'The phrase counter could not be written to disk.',

        // Ayarlar paneli grup başlıkları
        'Ses ve model': 'Audio & model',
        'Diller ve çeviri': 'Languages & translation',
        'Cevap önerileri': 'Reply suggestions',
        'Konuşmacılar': 'Speakers',
        'Bağlantı ve ince ayar': 'Connection & fine-tuning',
        'Oturum': 'Session',
        'Sonraki sistem sesi kaydı: 0,45 sn sabit bekleme, en fazla 4 sn konuşma. Oyun profilinden önceliklidir.': 'Next system audio capture: fixed 0.45 s silence, up to 4 s speech. Takes priority over the game profile.',
        "Discord modu": "Discord mode",
        "Discord modu açık": "Discord mode on",
        "Botsuz sistem sesi profili; normal ayarların korunur.": "Bot-free system audio profile; your normal settings are preserved.",
        "Discord modu açık; mikrofonda etkin değil.": "Discord mode on; inactive for microphone capture.",
        "Sistem sesi: 0,45 sn sabit bekleme, en fazla 4 sn konuşma. Oyun profilinden önceliklidir.": "System audio: fixed 0.45 s silence, up to 4 s speech. Takes priority over the game profile.",
        "Discord modu değiştirilemedi.": "Could not change Discord mode.",
        "Discord modu: 0,45 sn sabit bekleme, en fazla 4 sn konuşma; normal ayarların korunur.": "Discord mode: fixed 0.45 s silence, up to 4 s speech; your normal settings are preserved.",
        "Ses işleme yetişemiyor. GPU/CUDA durumunu kontrol et veya daha küçük bir model seç. Model otomatik değiştirilmez.": "Audio processing cannot keep up. Check GPU/CUDA availability or choose a smaller model. The model is never changed automatically.",
        "Ses bütçesi": "Audio budget",
        "Birleştirme (ses/işlem)": "Merges (audio/operations)",
        "Kuyruk (aktif ses hariç)": "Queue (excluding active audio)",
        "Atlanan ses": "Dropped audio",
        "Ses yükü ölçümü bekleniyor.": "Waiting for audio load measurements.",

        "Konuşmacıyı düzelt": "Correct speaker",
        "Konuşmacı kaydedilemedi.": "Could not save speaker.",
        "İptal": "Cancel",
        "HF model erişimini ve her iki modelin kullanım şartlarını kontrol edin.": "Check HF model access and the terms for both models.",
        "Konuşmacı durumu alınamadı": "Could not load speaker status",
        "Konuşmacı modeli hazır": "Speaker model ready",
        "Konuşmacı modeli kullanılamıyor": "Speaker model unavailable",
        "Konuşmacı modeli yükleniyor…": "Loading speaker model\u2026",
        "Konuşmacı tanıma kapalı": "Speaker identification off",
        "Konuşmacı tanıma: HF token gerekli": "Speaker identification: HF token required",
        "Model yeniden etkinleştirilmeli.": "Enable the model again.",
        "Model yüklenemedi. Bağlantıyı ve kurulumu kontrol edin.": "Could not load model. Check connection and installation.",
        "Pyannote bağımlılıklarını kur.bat ile kontrol edin.": "Check pyannote dependencies using kur.bat.",
        "Tanı özetini indir": "Download diagnostics summary",

        'Whisper Transkripsiyon + Çeviri Pro': 'Whisper Transcription + Translation Pro',
        'Canlı görüşme asistanı': 'Live conversation assistant',
        'Canlı çeviri ve konuşma asistanı': 'Live translation and conversation assistant',
        'Oyun modu': 'Game Mode',
        'Oyun modu açık': 'Game Mode on',
        'Bağlanıyor': 'Connecting',
        'Bağlı': 'Connected',
        'Bağlantı yok': 'Disconnected',
        'Ayarlar': 'Settings',
        'Beklet': 'Pause',
        'Devam Et': 'Resume',
        'Şimdi Gönder': 'Send now',
        'Aydınlık': 'Light',
        'Karanlık': 'Dark',
        'Kapat': 'Close',
        'Arayüz': 'Interface', 'Arayüz dili': 'Interface language',
        'AI önerileri kapalı — OpenAI anahtarı geçersiz.': 'AI suggestions are off — the OpenAI key is invalid.',
        'Seçili cevap modeline bu anahtarla erişilemiyor.': 'This key cannot access the selected reply model.',
        'Sağlayıcı anahtar denemesini kabul etmedi — model ayarını kontrol edin.': 'The provider rejected the key check — check the model setting.',
        'Eski HF token alanı profil dosyasından silinemedi. Alanı elle silip tokeni yenileyin.': 'The old HF token field could not be removed from the profile file. Delete it manually and rotate the token.',
        'Ad bu oturumda değiştirildi, ancak konuşmacı profiline kaydedilemedi.': 'The name changed for this session but could not be saved to the speaker profile.',
        'Model hazırlanıyor…': 'Preparing model…',
        'Model dosyaları hazırlanıyor ve belleğe yükleniyor (ilk kullanımda indirilir)': 'Preparing model files and loading into memory (downloads on first use)',
        'Model ısıtılıyor': 'Warming up the model',
        'AI 30 saniyede yanıt vermedi. Sağlayıcı isteği kapanana kadar aynı konuşma için yeni istek kısa süre bekletilebilir.': 'The AI did not answer within 30 seconds. A new request for the same line may be held briefly until the provider call closes.',
        'Bu konuşmacı artık bulunmuyor.': 'This speaker no longer exists.',
        'Bu oturumda kaydedildi, ancak diske yazılamadı.': 'Saved for this session but not written to disk.',
        'Bu oturumda kaydedildi, ancak diske yazılamadı; yeniden başlatınca kaybolur.': 'Saved for this session but not written to disk; it will be lost on restart.',
        'device_index tam sayı olmalı': 'device_index must be an integer',
        'Model erişimi yok': 'No model access', 'Deneme reddedildi': 'Check rejected',
        'Senin dilin': 'Your language',
        'Türkçe': 'Turkish',
        'Karşı taraf': 'Other party',
        '— seç —': '— select —',
        '🌐 Otomatik Algıla': '🌐 Detect automatically',
        '🌐 Dil Algıla': '🌐 Detect language',
        '🌐 Otomatik Algıla (karşının diliyle yanıtla)': '🌐 Detect automatically (reply in the other party’s language)',
        '🇯🇵 Japonca': '🇯🇵 Japanese', '🇬🇧 İngilizce': '🇬🇧 English',
        '🇩🇪 Almanca': '🇩🇪 German', '🇨🇳 Çince': '🇨🇳 Chinese',
        '🇸🇦 Arapça': '🇸🇦 Arabic', '🇫🇷 Fransızca': '🇫🇷 French',
        '🇪🇸 İspanyolca': '🇪🇸 Spanish', '🇷🇺 Rusça': '🇷🇺 Russian',
        '🇰🇷 Korece': '🇰🇷 Korean', '🇵🇹 Portekizce': '🇵🇹 Portuguese',
        '🇩🇰 Danca': '🇩🇰 Danish', '🇸🇪 İsveççe': '🇸🇪 Swedish',
        '🇫🇮 Fince': '🇫🇮 Finnish', '🇬🇷 Yunanca': '🇬🇷 Greek',
        '🇬🇪 Gürcüce': '🇬🇪 Georgian', '🇸🇰 Slovakça': '🇸🇰 Slovak',
        '🇦🇿 Azerice': '🇦🇿 Azerbaijani', '🇮🇹 İtalyanca': '🇮🇹 Italian',
        'Başlat': 'Start', 'Durdur': 'Stop', 'AKIŞ': 'FLOW', 'Hazır': 'Ready',
        'BAĞLANTI': 'CONNECTION', 'HEDEF DİL': 'TARGET LANGUAGE', 'Otomatik': 'Automatic',
        'KAYIT': 'CAPTURE', 'Kapalı': 'Off', 'Açık': 'On', 'GECİKME': 'LATENCY',
        'Ölçülüyor': 'Measuring', 'Henüz gecikme ölçümü yok.': 'No latency measurements yet.',
        'Görüşmeye hazırlık': 'Conversation readiness', 'Durumu kontrol et': 'Check status',
        'Model · Kontrol edilmedi': 'Model · Not checked', 'Ses · Cihaz seç': 'Audio · Select a device',
        'AI · Kontrol edilmedi': 'AI · Not checked', 'Yeniden kontrol et': 'Check again',
        'Sesi 3 saniye test et': 'Test audio for 3 seconds',
        'Seçili cihazı test et; sistem sesi için karşı taraftan ses çal.': 'Test the selected device; play remote audio when testing system capture.',
        'Konuşmaya göre bekleme süresi': 'Adaptive silence timing',
        'Önceki 3 cümleyi çeviride kullan': 'Use the previous 3 sentences for translation',
        'Kontrol için aç.': 'Expand to review.', 'ÇALIŞMA ALANI': 'WORKSPACE',
        'Ses ve dil ayarları': 'Audio and language settings', 'Bağlam Taşıma': 'Context carry-over',
        'Son 10 konuşma bağlam olarak kullanılır ve transkripsiyon doğruluğu artırılır': 'Uses the last 10 utterances as context to improve transcription accuracy',
        'Bağlam Hafızası:': 'Context memory:', '/ 10 kayıt': '/ 10 records',
        'Hızlı Kurulum — Karşı Tarafın Dili': 'Quick setup — Other party’s language',
        'Tek seçimle hem giriş dilini (Whisper) hem cevap önerisi dilini ayarlar. Senin dilin her zaman Türkçe kabul edilir. İnce ayar istersen aşağıdaki bölümleri tek tek de değiştirebilirsin.': 'One selection sets both the Whisper input language and the reply language. Your language is always treated as Turkish. You can still fine-tune the sections below.',
        'Karşı tarafın dilini üstteki görüşme şeridinden seçebilirsiniz.': 'Choose the other party’s language from the conversation bar above.',
        'Bunu ayarlayınca': 'Changing this updates', 'Giriş Dili': 'Input Language',
        've': 'and', 'Cevap Önerisi Dili': 'Reply Language',
        'otomatik güncellenir. Türkçe senin dilin olarak sabittir.': 'automatically. Turkish remains fixed as your language.',
        "1. Giriş Dili (PC'den gelen ses)": '1. Input Language (audio from the PC)',
        "PC'den alınan sesin dili. Whisper bunu yazıya döker ve otomatik çevirinin kaynağı da budur.": 'The language of the captured PC audio. Whisper transcribes it and uses it as the source for automatic translation.',
        'Konuşmacı Tanıma (Pyannote)': 'Speaker Diarization (Pyannote)',
        'Farklı konuşmacıları otomatik olarak tanımlar ve ayırt eder': 'Automatically detects and separates different speakers',
        'Konuşmacı Tanıma:': 'Speaker diarization:', '🤗 Hugging Face Token (Zorunlu)': '🤗 Hugging Face token (required)',
        '🔑 Token almak için tıklayın (Ücretsiz)': '🔑 Click to get a token (free)',
        'Not: Token girdikten sonra': 'Note: After entering the token,', 'buradan': 'accept',
        'kullanım şartlarını kabul edin': 'the usage terms here', 'Algılanan Konuşmacılar:': 'Detected speakers:',
        'Konuşmacı belirsiz': 'Speaker unclear',
        'Henüz konuşmacı algılanmadı': 'No speakers detected yet', 'Konuşmacıları Sıfırla': 'Reset speakers',
        '2. Çevrilecek Dil': '2. Translation Language',
        "Yapay zekâ her transkripti bu dile otomatik çevirir. Kaynak dil otomatik olarak 1. Giriş Dili'dir.": 'AI automatically translates each transcript into this language. The source is the Input Language above.',
        'Çeviri Servisi:': 'Translation service:', 'OpenAI (Resmi)': 'OpenAI (Official)',
        'Reseller ve resmi OpenAI anahtarları ayrı tutulur. Resmi seçenekte api.openai.com anahtarınızı girin.': 'Reseller and official OpenAI keys are stored separately. Enter your api.openai.com key for the official option.',
        'Şu dile çevir (kaynak: 1. Giriş Dili):': 'Translate into (source: Input Language):',
        '🔑 DeepL Free API Key almak için tıklayın': '🔑 Click to get a DeepL Free API key',
        'Çeviri servisi hazır değil': 'Translation service is not ready',
        'AI Cevap Önerisi': 'AI Reply Suggestions',
        'Sorulara otomatik cevap önerisi (Türkçe + Japonca + Romaji)': 'Automatic reply suggestions with Turkish meaning and pronunciation',
        'AI Önerileri Aktif': 'AI suggestions enabled', '🌐 Otomatik Çeviri': '🌐 Automatic translation',
        '💬 Otomatik Cevap Önerisi': '💬 Automatic reply suggestions',
        'Her yeni mesajda önerileri beklemeden üret (mesaj başına 2 AI çağrısı)': 'Generate suggestions for every new message without waiting (2 AI calls per message)',
        '💸 Ucuz Mod': '💸 Economy mode',
        'Tüm AI’da minimal reasoning — token tasarrufu (kalite hafif düşebilir)': 'Use minimal reasoning for all AI calls to save tokens (quality may decrease slightly)',
        '📊 Bu oturum:': '📊 This session:', 'token': 'tokens', 'Çeviri Dili': 'Translation Language',
        'Çeviri Sonucu:': 'Translation result:', '3. Cevap Önerisi Dili': '3. Reply Language',
        '"Soru-Cevap"ta AI bu dilde öneri verir; altında Türkçe karşılığı ve okunuşu da gösterilir.': 'AI suggests replies in this language and shows the Turkish meaning and pronunciation below.',
        '4. Cevap Önerisi Tonu': '4. Reply Tone',
        '😊 Arkadaşça (Samimi ve rahat)': '😊 Friendly (warm and relaxed)',
        '💬 Günlük (Doğal konuşma dili)': '💬 Casual (natural everyday speech)',
        '👔 Resmi (Kibar, nazik ve mesafeli)': '👔 Formal (polite and reserved)',
        'AI cevap önerileri üretirken bu konuşma üslubunu ve tonunu kullanır.': 'AI uses this style and tone when generating reply suggestions.',
        'Kalıp Cevaplar': 'Saved Replies',
        'Cevap önerilerinde ⭐ ile kaydettiğin hazır cümleler. AI beklemeden anında okunuşuyla kullan.': 'Replies saved with ⭐. Open them with pronunciation immediately without waiting for AI.',
        'Henüz kalıp yok. Cevap önerilerinin yanındaki ⭐ butonuyla sık kullandığın cümleleri buraya kaydet.': 'No saved replies yet. Use ⭐ beside a suggestion to save frequently used sentences here.',
        'Terim Sözlüğü': 'Term Glossary',
        'Özel adları yazıya dökümde tanıtır; çeviri karşılığını ve okunuşu AI cevaplarında korur.': 'Helps transcription recognize names and preserves preferred translations and pronunciations in AI replies.',
        'Her satır: kaynak | tercih edilen çeviri | Türkçe okunuş | hedef dil. Yalnız kaynak alanı zorunlu; en fazla 100 satır.': 'Each line: source | preferred translation | Turkish pronunciation | target language. Only source is required; maximum 100 lines.',
        'Sözlüğü Kaydet': 'Save glossary', 'Model Seçimi': 'Model Selection',
        'Daha büyük model = Daha iyi doğruluk ama daha yavaş': 'Larger model = better accuracy but slower',
        'Çok Hızlı': 'Very fast', 'Hızlı': 'Fast', 'Dengeli': 'Balanced', 'İyi': 'Good',
        'En İyi': 'Best', 'Hızlı+İyi': 'Fast + accurate', 'Model indiriliyor...': 'Downloading model...',
        'CPU kullan (GPU yoğunken / oyun oynarken önerilir)': 'Use CPU (recommended while the GPU is busy or gaming)',
        'Model Yükle': 'Load model', 'Model seçin ve yükleyin': 'Select and load a model',
        'Yakalama Modu:': 'Capture mode:', '🖥️ Karşı tarafı dinle (sistem sesi)': '🖥️ Listen to the other party (system audio)',
        '🎤 Kendi sesim (mikrofon dikte)': '🎤 My voice (microphone dictation)',
        'Karşı tarafın sesini yakalar; AI cevap önerileri bu mod için çalışır.': 'Captures the other party; AI reply suggestions work in this mode.',
        'Ses Kaynağı:': 'Audio source:', 'Yenile': 'Refresh', 'Yükleniyor...': 'Loading...',
        'Bas-Konuş (Alt) Mikrofonu:': 'Push-to-talk (Alt) microphone:',
        'Sistem ve AI Ayarları': 'System and AI Settings',
        'AI Sağlayıcısı': 'AI provider', 'Anthropic API Key': 'Anthropic API key', 'Resmi OpenAI API Key': 'Official OpenAI API Key',
        'AI Çeviri Modeli': 'AI Translation Model', 'AI Cevap & Okunuş Modeli': 'AI Reply & Pronunciation Model',
        'API ve Model Ayarlarını Kaydet': 'Save API and model settings', 'AI servisi hazır değil': 'AI service is not ready',
        'En Hızlı + En Tasarruflu': 'Fastest + most economical', 'Gelişmiş Akıl Yürütme (Mini)': 'Advanced reasoning (Mini)',
        'Akıl Yürütme (Mini)': 'Reasoning (Mini)', 'Yeni Nesil Akıl Yürütme (Mini)': 'Next-generation reasoning (Mini)',
        'Tasarruflu Mini': 'Economical Mini', 'Kararlı Mini': 'Stable Mini', 'Mini Kodlama': 'Mini coding',
        'Kodlama': 'Coding', 'En Yüksek Kalite': 'Highest quality', 'Yüksek Kalite': 'High quality',
        'Kararlı Büyük': 'Stable large', 'Standart Büyük': 'Standard large', 'Dengeli Standart': 'Balanced standard',
        'Eski Kararlı Büyük': 'Legacy stable large', 'En Gelişmiş Akıl Yürütme': 'Most advanced reasoning',
        'Akıl Yürütme': 'Reasoning', 'En Son Sohbet': 'Latest chat', 'Büyük Kodlama': 'Large coding',
        'Gelişmiş Kodlama': 'Advanced coding', 'Sessizlik Süresi (saniye)': 'Silence duration (seconds)',
        'VAD Hassasiyeti': 'VAD sensitivity', 'Canlı önizleme': 'Live preview',
        'Kısa cümlede erken kes (daha hızlı cevap)': 'Cut short sentences early (faster reply)',
        'Cümle sonu işaretiyle biten kısa cümlelerde 1,2 sn sessizliği beklemez. Canlı önizleme açıkken çalışır.': 'Does not wait for the 1.2 s silence after short sentences that end with sentence punctuation. Works while live preview is on.',
        'Canlı önizleme kapalı olduğu için erken kesim çalışmıyor.': 'Early cut is inactive because live preview is off.',
        'Erken kesim ayarı kaydedilemedi': 'Could not save the early cut setting',
        "Mikrofon oturumu Türkçe sürüyor; seçim sonraki Başlat'ta uygulanacak.": "Microphone session continues in Turkish; the choice will apply on the next Start.",
        "Sunucu yeniden başladı.": "Server restarted.",
        "Satır geçmişten kaldırıldı; cevap için yeniden seç.": "The line was removed from history; select again for an answer.",
        "⏳ Diğer pencerede hazırlanıyor…": "⏳ Being prepared in the other window…",
        "Bu satırın cevabı diğer pencerede (ya da önceki istekte) hazırlanıyor; gelince burada da görünecek.": "This line's answer is being prepared in the other window (or an earlier request); it will appear here too when ready.",
        "Diğer pencereden cevap gelmedi; tekrar dene.": "No answer came from the other window; try again.",
        "AI şu anda meşgul; birkaç saniye sonra tekrar dene.": "AI is busy right now; try again in a few seconds.",
        "AI meşgul; birkaç saniye sonra tekrar dene.": "AI is busy; try again in a few seconds.",
        "önbellekten": "from cache",
        "eksik liste — 🔄 ile yenile": "incomplete list — refresh with 🔄",
        "zaman aşımı": "timed out",
        "Sağlık": "Health",
        "Durum yükleniyor…": "Loading status…",
        "Cevaplar hazır; yenilemek için tekrar bas": "Answers ready; press again to refresh",
        "Cevaplar hazır · yenilemek için tekrar bas": "Answers ready · press again to refresh",
        "Eksik liste: bazı seçenekler üretilemedi": "Incomplete list: some options could not be generated",
        "Ana pencerenin cevapları · yenilemek için tekrar bas": "Main window's answers · press again to refresh",
        "Ana pencerenin cevabı bekleniyor…": "Waiting for the main window's answer…",
        "AI meşgul; birazdan yeniden denenecek…": "AI is busy; retrying shortly…",
        "Süzülen metin geri alınamadı: dinleme durmuş": "Filtered text could not be restored: listening has stopped",

        "Kayıt: Alt basılı — bırakınca biter. Türkçe konuş.": "Recording: Alt held — ends when released. Speak Turkish.",
        "Kayıt: Düğmeyle — tekrar basınca biter. Türkçe konuş.": "Recording: by button — ends when pressed again. Speak Turkish.",
        "Taslak hazır. Okunuş yaklaşık; karşı tarafa söyleyince “Söyledim” ile onayla.": "Draft ready. The pronunciation is approximate; after saying it, confirm with “I said it”.",
        "Bağlantı yeniden kuruluyor; hazırlanan cevap gelince gösterilecek.": "Reconnecting; the answer being prepared will be shown when it arrives.",
        "Söyledim ✓": "I said it ✓",
        "kayıt artık yok": "record no longer exists",
        "geçersiz istek": "invalid request",
        "yakalama durmuş": "capture has stopped",
        "Çalışıyor": "Working",
        "Kota doldu": "Quota exceeded",
        "Anahtar geçersiz": "Key invalid",
        "Hız sınırında": "Rate limited",
        "· AI çevirisine geçildi": "· switched to AI translation",
        "· AI yedeği yok": "· no AI fallback",
        "AI akışı": "AI streaming",
        "Halüsinasyon filtresi": "Hallucination filter",
        "Henüz metin süzülmedi": "No text filtered yet",
        "(açık)": "(on)",
        "(kapalı)": "(off)",
        "AI çağrıları": "AI calls",
        "Son hata": "Last error",
        "Durum bilgisi alınamadı.": "Could not get status information.",
        'Karşı taraf konuşurken metni anlık göster (yavaş donanımda kapatın)': 'Show text while the other party is speaking (disable on slow hardware)',
        'Temizle': 'Clear', 'Toplam Kayıt': 'Total records', 'Süre': 'Duration',
        'ASR p95': 'ASR p95', 'Çeviri p95': 'Translation p95', 'KARŞI TARAF': 'OTHER PARTY',
        'Konuşma akışı': 'Conversation', 'Sıfırla': 'Reset', 'İndirme biçimi': 'Download format',
        'İndir': 'Download', 'Geçmişte ayrıntılı ara': 'Search full history', 'Tarih filtresi': 'Date filter',
        'Konuşmacı filtresi': 'Speaker filter', 'Tüm geçmişte ara': 'Search all history',
        'Ses ölçümü bekleniyor': 'Waiting for audio measurement', 'Canlıya dön ↑': 'Return to live ↑',
        'İşlem aşamaları': 'Processing stages', 'Henüz işlem yok.': 'No processing yet.',
        'İlk konuşmayı bekliyoruz': 'Waiting for the first utterance',
        'Modeli ve ses kaynağını hazırlayıp üstten Başlat’a basın.': 'Prepare the model and audio source, then press Start above.',
        'Model seç ve yükle': 'Select and load a model', 'Ses cihazı seç': 'Select an audio device',
        'OpenAI anahtarını doğrula': 'Verify the OpenAI key', 'Başlat düğmesine bas': 'Press Start',
        'Konuşma hakkında sor': 'Ask about the conversation', 'Özet Al': 'Create summary', 'Sor': 'Ask',
        'AI Cevabı:': 'AI answer:', 'SENİN CEVABIN': 'YOUR REPLY', 'Ne söylemek istersin?': 'What would you like to say?',
        'Konuşmadan bir cümle seç. Cevabını Türkçe okunuşuyla seslendir.': 'Select a sentence from the conversation and speak your reply using the Turkish pronunciation guide.',
        'Öneri uzunluğu': 'Reply length', 'Kısa': 'Short', 'Normal': 'Normal', 'Detaylı': 'Detailed',
'Türkçeden çevir': 'Translate from Turkish',

        'Mikrofonla söyle': 'Speak with microphone', 'Türkçe konuş': 'Speak Turkish', 'Daha basit söyleyiş': 'Simpler wording', 'Asıl seçenekler': 'Original options',
        'Alt tuşunu basılı tutarak Türkçe konuş. Yazmak için yukarıdaki kutuyu kullan.': 'Hold Alt and speak Turkish. Use the box above to type instead.', 'Bitir ve çevir': 'Finish and translate',

        'Hızlı kalıplar': 'Quick phrases', 'Tekrar eder misin? · Daha yavaş lütfen': 'Repeat that · Please speak more slowly',
        'Cevabın burada hazırlanacak': 'Your reply will appear here',
        'Gelen konuşmada Cevap öner düğmesine bas.': 'Press Suggest reply on an incoming sentence.',
        'Yabancı dil bilmeden, okunuşu takip ederek yanıt ver.': 'Reply by following the pronunciation guide, even if you do not speak the language.',
        '1–4 ile okuma modunu aç · Esc ile kapat': 'Press 1–4 for Reading mode · Esc to close',
        'Metni düzelt': 'Edit text', 'Duyulan metin': 'Recognized text', 'Kaydet': 'Save', 'Vazgeç': 'Cancel',
        'Cevap öner': 'Suggest reply', 'Çevir': 'Translate', 'Kopyala': 'Copy', 'Büyüt': 'Enlarge',
        'Çeviriyi Kopyala': 'Copy translation', 'Cevabı Kopyala': 'Copy reply',
        'Cevaplar hazırlanıyor.': 'Preparing replies.', 'Henüz seçili bir konuşma yok.': 'No conversation selected yet.',
        'Kullanılabilir cevap alınamadı.': 'No usable reply was returned.', 'Böyle söyle': 'Say it like this',
        'Türkçe okunuş': 'Turkish pronunciation', 'Türkçe anlamı': 'Meaning in Turkish',
        'Okuma modu': 'Reading mode', 'Kalıplara kaydet': 'Save to phrases', 'Söyledim': 'Said',
        'Dinle': 'Listen', 'Yavaş dinle': 'Listen slowly', 'Sesi durdur': 'Stop audio',
        // Emoji-only dugmelerin title tooltip'leri (metin dugme etiketlerinden ayri)
        'Sesli dinle': 'Listen aloud', 'Büyük puntoyla göster': 'Show in large type',
        'Büyük puntoyla tam ekran göster': 'Show fullscreen in large type',
        'Kalıplardan sil': 'Remove from phrases',
        'Okunuş sorunlu': 'Pronunciation issue', 'Sorunlu': 'Report issue',
        '1–4 ile seçenek değiştir · Esc ile kapat': 'Press 1–4 to change option · Esc to close',
        'Bu cevap dili için hazır kalıp yok. Mevcut: Japonca, İngilizce, İspanyolca, Almanca, Fransızca, İtalyanca, Portekizce, Rusça, Korece, Çince, Arapça.': 'No quick phrases are available for this reply language. Available: Japanese, English, Spanish, German, French, Italian, Portuguese, Russian, Korean, Chinese, and Arabic.',


'Çeviri alınamadı. Tekrar dene.': 'Translation failed. Try again.',




        'Çeviri alınamadı': 'Translation failed',
        'Türkçe konuş. Bitir ve çevir düğmesine bas.': 'Speak Turkish, then press Finish and translate.',
        'Ses işleniyor; sonuç konuşma akışında da görünür.': 'Processing audio; the result will also appear in the conversation.',
        'Ses işlenemedi. Tekrar dene.': 'Audio could not be processed. Try again.',
        'Sesin çevrildi. Konuşma akışından okuma modunu açabilirsin.': 'Your speech was translated. You can open Reading mode from the conversation.',
        'Kontrol ediliyor…': 'Checking…', 'Durum alınamadı': 'Could not get status',
        'Kontrol başarısız': 'Check failed', 'Sunucuya ulaşılamadı. Yeniden kontrol et.': 'Could not reach the server. Check again.',
        'Doğrulandı': 'Verified', 'Anahtar ekle': 'Add key', 'Doğrulanıyor': 'Verifying',
        'Anahtarı düzelt': 'Fix key', 'Henüz doğrulanmadı': 'Not verified yet', 'Hizmete ulaşılamıyor': 'Service unavailable',
        'Yüklü': 'Loaded', 'Model · Seç ve yükle': 'Model · Select and load',
        'Çeviri sonucu': 'Translation result', 'Çeviri bekleniyor…': 'Waiting for translation…',
        'Çeviri alınamadı · ana pencerede tekrar dene': 'Translation failed · retry in the main window',
        'Çeviri atlandı': 'Translation skipped',
        'Çeviri gerekmiyor (aynı dil)': 'No translation needed (same language)',
        'Kaynak ve hedef dil aynı; çeviri gerekmiyor.': 'Source and target language match; no translation needed.', 'Çeviri sırada…': 'Translation queued…',
        'Çevriliyor…': 'Translating…', 'Çeviri için ana pencerede çeviriyi aç': 'Enable translation in the main window',
        'Cevap Önerisi': 'Suggest reply', 'Yükleniyor…': 'Loading…', 'Öneri alınamadı': 'Could not get suggestions',
        'Canlı çeviri': 'Live translation', 'Bağlantı kesildi': 'Disconnected', 'Konuşma bekleniyor': 'Waiting for speech',
        'Sistem sesini ve çeviriyi ana pencereden başlat.': 'Start system audio and translation in the main window.',
        'Görünüm': 'Appearance', 'Yazı': 'Text', 'Zemin': 'Background', 'Orijinal metin': 'Original text',
        'Başlıktan taşı, kenardan boyutlandır. Ctrl+Shift+O: göster/gizle. Ctrl+Shift+L: oyun kilidi; yalnız çeviri görünür. Kenarlıksız pencere modu önerilir.': 'Drag the header to move and resize from the edges. Ctrl+Shift+O: show/hide. Ctrl+Shift+L: game lock; only the translation remains visible. Borderless-windowed mode is recommended.',
        'Kutuyu yerleştir, sonra kilitle': 'Position the overlay, then lock it', 'Oyuna kilitle': 'Lock to game',
        'Kilitli · Ctrl+Shift+L': 'Locked · Ctrl+Shift+L', 'Tıklamalar oyuna geçiyor': 'Clicks pass through to the game',
        'Oyun senin, çeviri burada.': 'Stay in the game. Translation appears here.',
        'Ana pencerede Sistem sesi ve çeviriyi açıp Başlat’a bas. Duyulan konuşmanın çevirisi burada belirecek.': 'Enable system audio and translation in the main window, then press Start. Translated dialogue will appear here.',
        'Dinleme durdu': 'Listening stopped',
        'Oyun modunu masaüstü uygulamasından açabilirsin.': 'Open Game Mode from the desktop application.',
        'Çeviri kutusu açılamadı; bağlantının hazır olmasını bekle.': 'The translation overlay could not open; wait for the connection to become ready.',
        'Oyun modu değiştirilemedi.': 'Game Mode could not be changed.',
        'Oyun modu açık: dengeli hızlı diyalog profili. Sistem sesi ve çeviri açıkken Başlat’ı kullan.': 'Game Mode is on with the balanced fast-dialogue profile. Enable system audio and translation, then press Start.',
        'Oyun modu kapalı; normal ses ayarların geçerli.': 'Game Mode is off; your normal audio settings apply.',
        'İstek zaman aşımına uğradı; modu kontrol edip tekrar dene.': 'The request timed out; check the mode and try again.',
        'Dengeli hızlı diyalog profili ve çeviri kutusu': 'Balanced fast-dialogue profile and translation overlay',
        'Sistem sesi: 0,9 sn uyarlanabilir bekleme, 10 sn konuşma sınırı. Kapatınca normal ayarlar geçerli.': 'System audio: 0.9 s adaptive wait and 10 s speech limit. Normal settings return when disabled.',

        // --- W15 kapsama tamamlamasi: dinamik durum/hata/etiket metinleri ---
        'API anahtarı kaydedildi': 'API key saved',
        'API anahtarı yüklendi': 'API key loaded',
        '"Konuşmaya göre bekleme" açıkken etkin aralık 0,65–2,0 sn; konuşma uzadıkça otomatik ayarlanır.': 'When “Adaptive silence timing” is on the range is 0.65–2.0 s; it adjusts as speech lengthens.',
        '· 3 saniyelik ölçüm': '· 3-second measurement',
        '· Canlı ölçüm': '· Live measurement',
        'AI anahtarı uyarısını kapat': 'Dismiss AI key warning',
        'AI cevabı': 'AI answer',
        'AI cevap önerisi hakkında bilgi': 'About AI reply suggestions',
        'AI düşünüyor…': 'AI is thinking…',
        'AI isteği zaman aşımına uğradı; tekrar deneyebilirsiniz.': 'The AI request timed out; you can try again.',
        'AI öneri ayarı kaydedilemedi': 'AI suggestion setting could not be saved',
        'AI önerileri devre dışı': 'AI suggestions disabled',
        'AI önerileri kapalı — OpenAI anahtarı eksik.': 'AI suggestions are off — the OpenAI key is missing.',
        'API hatası': 'API error',
        'API key geçersiz': 'Invalid API key',
        'Akış bekletildi': 'Flow paused',
        'Akışı güncel tutmak için çeviri atlandı. Çevir düğmesiyle isteyebilirsiniz.': 'Translation skipped to keep the flow current. You can request it with the Translate button.',
        'Alt PTT başlatılamadı': 'Alt PTT could not be started',
        'Arama sırasında bağlantı hatası': 'Connection error while searching',
        'Aramanıza uygun kalıp bulunamadı.': 'No phrases match your search.',
        'Arkadaşça': 'Casual',
        'Ayar bu oturum için güncellendi.': 'Setting updated for this session.',
        'Ayar kaydedilemedi; son onaylanan değer geri yüklendi.': 'Setting could not be saved; the last approved value was restored.',
        'Ayar panelini aç': 'Open settings panel',
        'Ayarları kapat': 'Close settings',
        'Aydınlık temaya geç': 'Switch to light theme',
        'Bas-konuş başlatılamadı': 'Push-to-talk could not be started',
        'Bağlam taşıma hakkında bilgi': 'About context carry-over',
        'Bağlantı hatası': 'Connection error',
        'Bağlantı hatası: konuşmacı adı kaydedilemedi': 'Connection error: speaker name could not be saved',
        'Bağlantı koptu': 'Connection lost',
        'Bağlantı yeniden kuruluyor.': 'Reconnecting.',
        'Bağlantıyı kontrol edip tekrar deneyin.': 'Check the connection and try again.',
        'Bağlanıyor…': 'Connecting…',
        'Bağlı değil': 'Not connected',
        'Başlat düğmesi kullanılabilir': 'Start button available',
        'Bekletme durumu değiştirilemedi': 'Pause state could not be changed',
        'Beğenmediysen yeni öneriler üret': 'Generate new suggestions if you don’t like these',
        'Bir transkript seçin.': 'Select a transcript.',
        'Canlı konuşma durumu': 'Live conversation status',
        'Cevap alınamadı': 'Could not get answer',
        'Cevap alınamadı.': 'Could not get an answer.',
        'Cevap alınamadı. Cevap öner düğmesiyle tekrar deneyin.': 'Could not get an answer. Retry with the Suggest Reply button.',
        'Cevap modeli değiştirilemedi': 'Reply model could not be changed',
        'Cihaz değişti. Yeni cihazı tekrar test et.': 'Device changed. Test the new device again.',
        'Claude çeviri aktif': 'Claude translation active',
        'Ctrl+Shift+L başka uygulamada kullanılıyor': 'Ctrl+Shift+L is used by another app',
        'Cümle, anlam veya okunuş ara…': 'Search sentence, meaning or pronunciation…',
        'Dil algılama güveni (metnin doğruluğu değil)': 'Language detection confidence (not text accuracy)',
        'Dil değiştirilemedi:': 'Language could not be changed:',
        'Dinleniyor (bağlantı geri geldi)': 'Listening (connection restored)',
        'Diğer seçenekler hazırlanıyor': 'Other options are being prepared',
        'Düzeltilmiş metin için cevaplar yeniden hazırlanabilir.': 'Replies can be regenerated for the corrected text.',
        'Düzeltme kaydedilemedi.': 'Correction could not be saved.',
        'Düzeltme kaydediliyor…': 'Saving correction…',
        'Eksik adımı açmak için ilgili düğmeye bas. Ses cihazının seçili olması ses sinyali alındığını doğrulamaz.': 'Press the matching button to open a missing step. A selected audio device does not verify that audio signal is received.',
        'Gelecek önerilerde tekrarlama': 'Repeats in future suggestions',
        'Gelişmiş konuşmacı tanıma aktif!': 'Advanced speaker diarization is on!',
        'Geçersiz model seçimi.': 'Invalid model selection.',
        'Geçmiş temizlendi.': 'History cleared.',
        'Giriş dili hakkında bilgi': 'About input language',
        'Giriş sesi bekletildi — Ctrl basılı tutarak istediğin anı dinleyip çevirebilirsin': 'Input audio paused — hold Ctrl to hear and translate the moment you want',
        'Giriş sesi devam ediyor': 'Input audio is running',
        'Gönderilemedi': 'Could not send',
        'Görüşme kontrolleri': 'Conversation controls',
        'Günlük': 'Casual',
        'HF token doğrulanamadı. Bağlantıyı kontrol edip tekrar deneyin.': 'HF token could not be verified. Check the connection and try again.',
        'Hazırlanıyor': 'Preparing',
        'Henüz kalıp yok. Cevap kartındaki Kalıplara kaydet düğmesiyle bir cümle ekleyin.': 'No phrases yet. Add a sentence with the Save to phrases button on a reply card.',
        'Henüz kayıt yok': 'No records yet',
        'Hızlı kurulum hakkında bilgi': 'About quick setup',
        'Kalan seçenekler alınamadı': 'Remaining options could not be fetched',
        'Kalıcı ayarlar kullanılamıyor; değişiklikler yalnız bu pencerede tutuluyor.': 'Persistent settings unavailable; changes are kept in this window only.',
        'Kalıp cevaplar hakkında bilgi': 'About phrase replies',
        'Kalıp cevaplarda ara': 'Search phrase replies',
        'Karanlık temaya geç': 'Switch to dark theme',
        'Karşı tarafın dili': 'Other party’s language',
        'Kayıt değişti; güncel metin üstte. Taslağını kontrol edip tekrar kaydet.': 'Record changed; current text is above. Check your draft and save again.',
        'Kayıt sayısı:': 'Record count:',
        'Kayıtlar temizlendi': 'Records cleared',
        'Kendi konuşmanı düz metne döker (çeviri/AI önerisi yok). Mikrofonunu seç.': 'Turns your own speech into plain text (no translation/AI suggestion). Select your microphone.',
        'Kilit değiştirilemedi; tekrar dene': 'Lock could not be toggled; try again',
        'Konuşma alınıyor': 'Receiving speech',
        'Konuşma aramasını temizle': 'Clear conversation search',
        'Konuşma hakkında bir soru sorun…': 'Ask a question about the conversation…',
        'Konuşma hakkında soru': 'Question about the conversation',
        'Konuşma özeti': 'Conversation summary',
        'Konuşmacı': 'Speaker',
        'Konuşmacı adı kaydedilemedi': 'Speaker name could not be saved',
        'Konuşmacı tanıma hakkında bilgi': 'About speaker diarization',
        'Konuşmacı tanıma için Hugging Face token gerekli': 'Hugging Face token required for speaker diarization',
        'Konuşmacı:': 'Speaker:',
        'Konuşmacılar sıfırlandı': 'Speakers reset',
        'Kayıtlar indirilemedi. Bağlantıyı kontrol edip tekrar deneyin.': 'Transcripts could not be downloaded. Check your connection and try again.',
        'Konuşmacılar sıfırlanamadı': 'Speakers could not be reset',
        'Konuşmacılar sıfırlanamadı. Bağlantıyı kontrol edip tekrar deneyin.': 'Speakers could not be reset. Check your connection and try again.',
        'Konuşmalarda ara': 'Search conversations',
        'Konuşmalarda ara…': 'Search conversations…',
        'Konuşmaya göre bekleme': 'Adaptive silence timing',
        'Konuşmayı dinliyor': 'Listening to the speech',
        'Lütfen bir ses cihazı seçin': 'Please select an audio device',
        'Lütfen bir soru yazın': 'Please write a question',
        'Metin düzeltildi': 'Text corrected',
        'Model kontrolü başarısız:': 'Model check failed:',
        'Model listesi alınamadı': 'Model list could not be loaded',
        'Model listesi alınamadı. Bağlantıyı kontrol edip tekrar deneyin.': 'Model list could not be loaded. Check your connection and try again.',
        'Model seçimi hakkında bilgi': 'About model selection',
        'O ana kadar biriken sesi sessizliği beklemeden hemen yazıya dök': 'Transcribe the audio gathered so far immediately, without waiting for silence',
        'Okunuş geri bildirimi bu cihazda kaydedildi': 'Pronunciation feedback saved on this device',
        'Okunuş iyi': 'Pronunciation good',
        'Okunuş kalite geri bildirimi': 'Pronunciation quality feedback',
        'Okunuş yazısını büyüt': 'Enlarge pronunciation text',
        'Okunuş yazısını küçült': 'Shrink pronunciation text',
        'OpenAI anahtarı kullanılabilir': 'OpenAI key available',
        'OpenAI anahtarı şu anda doğrulanamadı — bağlantıyı kontrol edin.': 'The OpenAI key could not be verified right now — check the connection.',
        'OpenAI çeviri aktif': 'OpenAI translation active',
        'Oyun modu açıkken sistem sesi 0,9 sn uyarlanabilir bekleme kullanır.': 'With Game Mode on, system audio uses 0.9 s adaptive wait.',
        'Oyun çeviri kutusunu masaüstü uygulamasından açabilirsin.': 'You can open the game overlay from the desktop app.',
        'Oyun üstünde kullanmak için masaüstü uygulamasından aç': 'To use it above a game, open it from the desktop app',
        'Ses cihazı bağlantısı kesildi': 'Audio device disconnected',
        'Ses işleme hatası': 'Audio processing error',
        'Ses modelde çözümleniyor': 'Resolving audio in the model',
        'Ses tepeleri kırpılıyor · sesi azalt': 'Audio peaks are clipping · lower the volume',
        'Ses testi tamamlanamadı.': 'Audio test could not be completed.',
        'Ses testi zaman aşımına uğradı. Cihazı kontrol et.': 'Audio test timed out. Check the device.',
        'Ses yakalama başladı - Konuşmalar otomatik algılanacak': 'Audio capture started — speech will be detected automatically',
        'Ses yakalama başlar başlamaz kapandı': 'Audio capture closed right after starting',
        'Ses yakalama durdurulamadı': 'Audio capture could not be stopped',
        'Ses yakalama kapalı': 'Audio capture off',
        'Ses çok düşük': 'Audio too low',
        'Ses çözümleniyor': 'Resolving audio',
        'Ses ölçülüyor… Seçili kaynaktan ses çal veya konuş.': 'Measuring audio… Play sound or speak into the selected source.',
        'Sistem hafızasını ve takılan transkripsiyon döngülerini temizler.': 'Clears system memory and stuck transcription loops.',
        'Sistem ve hafıza sıfırlandı': 'System and memory reset',
        'Socket.IO yüklenemedi, canlı özellikler çalışmayacak': 'Socket.IO could not be loaded; live features will not work',
        'Son 120 final yazıya dökümün yüzde 95 gecikmesi': 'P95 latency of the last 120 final transcriptions',
        'Son 120 otomatik çevirinin yüzde 95 gecikmesi': 'P95 latency of the last 120 automatic translations',
        'Sonuç yok': 'No results',
        'Sunucu yeniden başladı': 'Server restarted',
        'Sunucuya bağlandı': 'Connected to server',
        'Sözlük kaydedilemedi': 'Glossary could not be saved',
        'Terim sözlüğü hakkında bilgi': 'About the term glossary',
        'Token hatası! Lütfen kontrol edin': 'Token error! Please check',
        'Token kaldırılamadı': 'Token could not be removed',
        'Token kaldırıldı': 'Token removed',
        "Tüm AI'da minimal reasoning — token tasarrufu (kalite hafif düşebilir)": 'Minimal reasoning across all AI — saves tokens (quality may drop slightly)',
        'Listedeki kayıtlar temizlenecek ve geri yüklenmeyecek. Eski metinler diskteki transkript dosyalarından silinmez. Emin misiniz?': 'The listed records will be cleared and not restored. Earlier text is not erased from the transcript files on disk. Are you sure?',
        'Tüm konuşmacı bilgileri sıfırlanacak. Emin misiniz?': 'All speaker information will be reset. Are you sure?',

        'Veri gelmedi · ses çalıp tekrar test et': 'No data arrived · play audio and test again',
        'Yakalama başlatılamadı': 'Capture could not be started',
        'Yanıt süresi doldu. Tekrar deneyebilirsiniz.': 'Response timed out. You can try again.',
        'Yapay zekâ her transkripti bu dile otomatik çevirir. Kaynak dil otomatik olarak 1. Giriş Dili': 'AI automatically translates each transcript into this language. Source is automatically Input Language',
        'Yavaş': 'Slow',
        'model seç ve yükle': 'select and load a model',
        'model yüklü': 'model loaded',
        'ses cihazı seç': 'select an audio device',
        'ses cihazı seçili': 'audio device selected',
        'Çeviri aktif': 'Translation active',
        'Çeviri alınamadı. Çevir düğmesiyle yeniden deneyebilirsiniz.': 'Could not translate. You can retry with the Translate button.',
        'Çeviri devre dışı': 'Translation disabled',
        'Çeviri dili hakkında bilgi': 'About translation language',
        'Çeviri isteği yok': 'No translation request',
        'Çeviri kutusu açılamadı. Tekrar dene.': 'Overlay could not be opened. Try again.',
        'Çeviri modeli değiştirilemedi': 'Translation model could not be changed',
        'Çeviri servisinden yanıt bekleniyor': 'Waiting for translation service response',
        'Çeviri servisine bağlanılamadı': 'Could not connect to translation service',
        'Çeviri yanıtı bekleniyor': 'Waiting for translation response',
        'Çeviri:': 'Translation:',
        'Önce ana pencerenin bağlantısının hazır olmasını bekle.': 'Wait for the main window connection to be ready first.',
        'Önce ses cihazını seç.': 'Select an audio device first.',
        'Önce ses yakalamayı başlat': 'Start audio capture first',
        'Önceki oturum kapanıyor, bekleniyor...': 'Previous session is closing, waiting…',
        'Öneri isteği başarısız oldu; tekrar dene.': 'Suggestion request failed; try again.',
        'Öneri isteği zaman aşımına uğradı.': 'Suggestion request timed out.',
        'Özet hazırlanıyor…': 'Preparing summary…',
        'önce model ve cihazı hazırla': 'prepare the model and device first',
        'İlk backend kimliği alınamadı:': 'Could not get initial backend id:',
        'İndirilecek kayıt yok': 'No records to download',
        'İsim girin': 'Enter a name',
        'İstatistikler güncellenemedi:': 'Stats could not be updated:',
        'İstek tamamlanamadı': 'Request could not be completed',
        'İstek zaman aşımına uğradı.': 'Request timed out.',
        'Bas-konuş isteği zaman aşımına uğradı': 'Push-to-talk request timed out',
        'İstek zaman aşımına uğradı. Taslağın korundu; yeniden deneyebilirsin.': 'Request timed out. Your draft is kept; you can try again.',
        'Sesiniz işleniyor ve çevriliyor...': 'Your audio is being processed and translated…',
        'Soru işleniyor...': 'Processing your question…',
        'Token doğrulanıyor...': 'Verifying token…',
        'Diğer öneriler hazırlanıyor...': 'More suggestions are being prepared…',
        'Son konuşma işlenemeden durduruldu (kuyruk doluydu)': 'The last utterance was stopped unprocessed (queue was full)',
        'Sunucu yeniden başladı: kayıt durdu. Model yüklenince tekrar başlatabilirsin.': 'Server restarted: capture stopped. You can start again once the model loads.',
        'Bağlantı geri geldi, kayıt devam ediyor': 'Connection restored, capture resumed',
        'Pyannote başarıyla yüklendi!': 'Pyannote loaded successfully!',
        'Sunucu bağlantısı geri geldi': 'Server connection restored',
        'Kaydedildi — AI artık bunu söylediğini biliyor': 'Saved — the AI now knows you said this',
        'AI cevabı alınamadı': 'Could not get AI answer',
        'Bağlantı hatası — token doğrulanamadı': 'Connection error — token could not be verified',
        'Kaydedilecek cümle yok': 'Nothing to save',
        'Kopyalanamadı': 'Could not copy',
        'Metin bulunamadı': 'Text not found',
        'Tarayıcı sesli okumayı desteklemiyor': 'Browser does not support speech synthesis',
        'Sesli okuma başlatılamadı. Windows ses ayarlarını kontrol edip tekrar deneyin.': 'Speech playback failed. Check Windows voice settings and try again.',
        'Token geçersiz veya model yüklenemedi': 'Invalid token or model failed to load',
        'Bu cümle zaten kalıplarda': 'This sentence is already in your phrases',
        'Kalıp cevaplara eklendi': 'Added to phrase replies',
        'Otomatik çeviri açık': 'Auto-translation on',
        'Otomatik çeviri kapalı': 'Auto-translation off',
        'Çeviri modeli değiştirildi': 'Translation model changed',
        'Ctrl basılı — soru dinleniyor (bırakınca yazıya dökülür)': 'Ctrl held — listening for your question (release to transcribe)',
        'Sesiniz dinleniyor — bitirdiğinizde çevrilir': 'Listening — your speech will be translated when you finish',
        'Sesiniz çevrildi ve eklendi!': 'Your speech was translated and added!',
        'Otomatik cevap önerisi açık — her yeni mesajda öneriler kendiliğinden gelir': 'Auto reply suggestions on — suggestions arrive on each new message',
        'Otomatik cevap önerisi kapalı': 'Auto reply suggestions off',
        'Panoya kopyalandı!': 'Copied to clipboard!',
        'Gönderildi, yazıya dökülüyor...': 'Sent, transcribing…',
        'Sunucu bağlantısı koptu — yeniden bağlanılıyor...': 'Server connection lost — reconnecting…',
        'Okunuş (Latin):': 'Pronunciation (Latin):',
        'Okunuş (Pinyin):': 'Pronunciation (Pinyin):',
        'Okunuş (Romanizasyon):': 'Pronunciation (Romanization):',
        'Okunuş:': 'Pronunciation:',
        'Türkçe okunuş:': 'Turkish pronunciation:',
        'AI önerileri aktif': 'AI suggestions on',
        'Cevap modeli değiştirildi': 'Reply model changed',
        '🇹🇷 Türkçe': '🇹🇷 Turkish',
        "Bu dil için Windows'ta yüklü ses yok (Ayarlar → Zaman ve Dil → Konuşma'dan ekleyin)": 'No installed Windows voice for this language (add one under Settings → Time & Language → Speech)',
        'Kayıt': 'Records',
        'Toplam Kayıt': 'Total Records',
        'Süre': 'Duration',
        'Her satır: kaynak | tercih edilen çeviri | Türkçe okunuş | hedef dil. Yalnız kaynak alanı zorunludur; diğerleri boş bırakılabilir.': 'Each line: source | preferred translation | Turkish pronunciation | target language. Only the source field is required; the rest can be left empty.',
        'İndirme biçimi': 'Download format',
        'Tüm geçmişte ara': 'Search all history',
        'Geçmişte ayrıntılı ara': 'Search history in detail',
        'Düzeltilmiş metin': 'Corrected text',
        'Özet Al': 'Get Summary',
        'Ne söylemek istersin?': 'What do you want to say?',
        'Bitir ve çevir': 'Finish & Translate',
        'Türkçeden çevir': 'Translate from Turkish',
        'Tekrar eder misin? · Daha yavaş lütfen': 'Can you repeat? · Slower please',
        'Biraz yavaş konuşur musun?': 'Can you speak a bit slower?',
        'Bir saniye lütfen': 'One moment please',
        'Ses cihazı seç': 'Select audio device',
        'Model Seçimi': 'Model Selection',
        'Model seçin ve yükleyin': 'Select and load a model',
        'Canlı önizleme': 'Live preview',
        'Canlıya dön ↑': 'Back to live ↑',
        'Sessizlik Süresi (saniye)': 'Silence Duration (seconds)',
        'Bağlam Taşıma': 'Context carry-over',
        'Giriş Dili': 'Input Language',
        'Cevap Önerisi Dili': 'Reply Language',
        'Konuşmacıları Sıfırla': 'Reset speakers',
        'Çevrilecek Dil': 'Translation Language',
        'Cevabı Kopyala': 'Copy Answer',
        'Böyle söyle': 'Say it like this',
        'Söyledim': 'I said it',
        'AI Cevap & Okunuş Modeli': 'AI Answer & Pronunciation Model',
        'Kısa': 'Short',
        'Detaylı': 'Detailed',
        'En Gelişmiş Akıl Yürütme': 'Most Advanced Reasoning',
        'Gelişmiş Akıl Yürütme (Mini)': 'Advanced Reasoning (Mini)',
        'Yeni Nesil Akıl Yürütme (Mini)': 'Next-Gen Reasoning (Mini)',
        'Büyük Kodlama': 'Large Coding',
        'Kararlı Mini': 'Stable Mini',
        'Standart Büyük': 'Standard Large',
        'Yüksek Kalite': 'High Quality',
        'En Yüksek Kalite': 'Highest Quality',
        'Hızlı': 'Fast',
        'Dengeli + Hızlı (akıl yürütme)': 'Balanced + Fast (reasoning)',
        'Hızlı+İyi': 'Fast+Good',
        'Cevap önerileri üretirken bu konuşma üslubunu ve tonunu kullanır.': 'Uses this conversation style and tone when generating reply suggestions.',
        'Cevapların hazırlanacağı dil': 'Language replies will be prepared in',
        'Model · Seç ve yükle': 'Model · Select and load',
        'Ses · Cihaz seç': 'Audio · Select a device',
        'Henüz işlem yok.': 'No activity yet.',
        'Henüz seçili bir konuşma yok.': 'No conversation selected yet.',
        'Doğrulanıyor': 'Verifying',
        'Henüz doğrulanmadı': 'Not verified yet',
        'Durum alınamadı': 'Could not get status',
        'Sunucuya ulaşılamadı. Yeniden kontrol et.': 'Could not reach the server. Check again.',
        'Hizmete ulaşılamıyor': 'Service unreachable',
        'Cevap önerileri üretirken bu tonu kullanır.': 'Uses this tone when generating reply suggestions.',
        'Yükleniyor…': 'Loading…',
        'Sıfırla': 'Reset',
        'Vazgeç': 'Cancel',
        'Geçmişte ara': 'Search history',
        'Konuşma bekleniyor': 'Waiting for speech',
        'Türkçe anlamı': 'Turkish meaning',
        'Yavaş dinle': 'Listen slowly',
        'Yazı': 'Text',
        'Tıklamalar oyuna geçiyor': 'Clicks pass through to the game',
        'Ses cihazları yüklenemedi. Yenile butonuna tıklayarak tekrar deneyin.': 'Audio devices could not be loaded. Click refresh to retry.',
        'Ses cihazları yüklenemedi.': 'Audio devices could not be loaded.',
        'Henüz kalıp yok. Cevap önerilerinin yanındaki ⭐ butonuyla sık kullandığın cümleleri buraya ekle.': 'No phrases yet. Add frequent sentences here with the ⭐ button next to reply suggestions.',
        'Anlamadım': 'I don’t understand',
        'Nasılsın?': 'How are you?',
        'Adın ne?': 'What is your name?',
        'Teşekkür ederim': 'Thank you',
        'Görüşürüz': 'See you',
        'İyiyim, ya sen?': 'I’m good, and you?',
        'Yardım eder misin?': 'Can you help me?',
        'Evet': 'Yes',
        'Hayır': 'No',
        'Tamam': 'OK',
        'İyi': 'Good',
        'Memnun oldum': 'Nice to meet you',
        'Affedersiniz': 'Excuse me',
        'Rica ederim': 'You’re welcome',
        'Merhaba': 'Hello',
        'Nerelisin?': 'Where are you from?',
        'Öneri alınamadı': 'No suggestion received',
        'Eksik adımı açmak için ilgili düğmeye bas.': 'Press the matching button to open a missing step.',
        'Canlı taslak': 'Live draft',
        'Dinleniyor': 'Listening',
        'Bağlantı kesildi': 'Disconnected',
        'Çeviri bekleniyor…': 'Translation pending…',
        'Çeviri sırada…': 'Translation queued…',
        'Çeviri için ana pencerede çeviriyi aç': 'Enable translation in the main window for translation',
        'Hazır —': 'Ready —',
        'Gerekli —': 'Required —',
        'Düzelt ve çevir': 'Correct and translate',
        'Mevcut cevap önerileri de yenilenir.': 'Existing reply suggestions are also refreshed.',
        'Okunuşu kopyala': 'Copy pronunciation',
        'Orijinal cümle': 'Original sentence',
        'Transkripsiyon geride kalıyor (GPU yoğun olabilir). Model panelinden "CPU kullan" seçeneğini deneyin.': 'Transcription is falling behind (the GPU may be busy). Try "Use CPU" in the model panel.',
        'Hızlı, düşünmeyen, ucuz': 'Fast, non-reasoning, cheap',
        'Önerilen': 'Recommended',
        'Türkçe Okunuş:': 'Turkish Pronunciation:',
        'Karşı tarafın dili ayarlandı:': 'Other party language set:',
        'Çeviri alınamadı.': 'Could not translate.',
        '✓ Kaydedildi — AI artık bunu söylediğini biliyor': '✓ Saved — the AI now knows you said this',
        'Seçili konuşma': 'Selected conversation',
        'Seçenekler hazırlanıyor': 'Options are being prepared',
        'Hazır — sistem sesi dinleniyor': 'Ready — listening to system audio',

        // --- Backend (buyedektir.py) 'error'/'message' alanlari ---
        // Socket 'error' emit'leri ve /api/* jsonify yanitlari DOM'a alert/
        // durum metni olarak duser; MutationObserver bunlari buradan cevirir.
        // Yeni backend mesaji eklenirse check-i18n-coverage.js yakalar.
        'Yetkisiz istek': 'Unauthorized request',
        'JSON gövdesi nesne olmalı': 'JSON body must be an object',
        'Ayarlar JSON nesnesi olmalı': 'Settings must be a JSON object',
        'Bu konuşma için bir AI isteği zaten sürüyor.': 'An AI request is already running for this conversation.',
        'AI şu anda meşgul; lütfen kısa süre sonra tekrar deneyin.': 'AI is busy right now; please try again shortly.',
        'Mikrofon kaydı güvenlik sınırı olan 120 saniyede durduruldu.': 'Microphone recording stopped at the 120-second safety limit.',
        'Mikrofon akışı okunamadı; kayıt durduruldu. Cihaz bağlantısını kontrol edin.': 'Microphone stream could not be read; recording stopped. Check the device connection.',
        'Başka bir model yükleme işlemi zaten devam ediyor.': 'Another model load is already in progress.',
        'Yeni GPU modeli mevcut modelle birlikte belleğe sığmadı. Mevcut model korundu. Daha küçük model seçin veya uygulamayı yeniden başlatıp istediğiniz modeli yükleyin.': 'The new GPU model did not fit in memory alongside the current one. The current model was kept. Pick a smaller model or restart the app and load the model you want.',
        'Ses cihazı yanıt vermiyor; yakalama durduruldu.': 'Audio device is not responding; capture stopped.',
        'Başlatma beklerken yakalama oturumu kapandı': 'Capture session closed while waiting for startup',
        'Ses cihazından veri okunamadı; yeniden deneniyor.': 'Could not read from the audio device; retrying.',
        'Ses cihazı koptu, yakalama durduruldu.': 'Audio device disconnected; capture stopped.',
        'Ses yakalama sırasında beklenmeyen bir hata oluştu.': 'An unexpected error occurred during audio capture.',
        'Oyun modu açık/kapalı değeri gerekli.': 'Game mode on/off value required.',
        'speaker_id ve gecerli name gerekli': 'speaker_id and a valid name required',
        'Geçersiz çeviri sağlayıcısı': 'Invalid translation provider',
        'API key gerekli veya geçersiz': 'API key required or invalid',
        'API key gerekli': 'API key required',
        'enabled boolean olmalı': 'enabled must be a boolean',
        'active boolean olmalı': 'active must be a boolean',
        'paused boolean olmalı': 'paused must be a boolean',
        'Discord modu açık/kapalı değeri gerekli.': 'Discord mode on/off value is required.',
        'Geçersiz istek': 'Invalid request',
        'Desteklenmeyen dil': 'Unsupported language',
        'model metin olmalı': 'model must be a string',
        'settings nesne olmalı': 'settings must be an object',
        'device_id tam sayı olmalı': 'device_id must be an integer',
        'capture_mode system veya mic olmalı': 'capture_mode must be system or mic',
        'confirmation_id geçersiz': 'confirmation_id is invalid',
        'conversation_generation tam sayı olmalı': 'conversation_generation must be an integer',
        'Bu metin gürültü/sessizlik olarak algılandı; cevap üretilmedi.': 'This text was detected as noise/silence; no reply was generated.',
        'Kayıt sürerken geçmiş temizlendi veya yakalama durduruldu; bu kayıt iptal edildi. Lütfen yeniden konuşun.': 'History was cleared or capture was stopped during recording; this recording was cancelled. Please speak again.',
        'Geçmiş diske kaydedilemediği için temizlenmedi. Dosya başka bir program tarafından kullanılıyor ya da disk dolu olabilir; lütfen tekrar deneyin.': 'History was not cleared because it could not be saved to disk. The file may be in use by another program or the disk may be full; please try again.',
        'Kayıtlar temizlenemedi; lütfen tekrar deneyin.': 'Records could not be cleared; please try again.',
        'Sıfırlama kaydedilemedi; lütfen tekrar deneyin.': 'Reset could not be saved; please try again.',
        'Çeviri kuyruğu dolu veya kapalı. Metin değiştirilmedi; yeniden deneyin.': 'Translation queue is full or closed. Text was not changed; try again.',
        'Önce bir Whisper modeli seç ve yükle; ardından mikrofonla söyleyebilirsin.': 'Select and load a Whisper model first; then you can speak with the microphone.',
        'Okunuş alınamadı. Yabancı metni okunuş yerine kullanma; Cevap öner ile tekrar dene.': 'Pronunciation unavailable. Do not read the foreign text as pronunciation; retry with Suggest reply.',
        'SRT için ölçülmüş zamanı olan kayıt yok (ör. yalnız mikrofon kayıtları). TXT veya JSON olarak indirebilirsin.': 'No records with measured timing for SRT (e.g. only microphone recordings). You can download as TXT or JSON.',
        'Taslak hazır. Karşı tarafa söyleyince “Söyledim” ile onayla.': 'Draft ready. After saying it to the other person, confirm with “I said it”.',
        'Çeviri hazır ama Türkçe okunuş alınamadı. Yabancı metni okuma; tekrar dene veya yazarak çevir.': 'Translation ready but the Turkish pronunciation is unavailable. Do not read the foreign text; retry or translate by typing.',
        'Türkçe metin': 'Turkish text',
        'Geçersiz çeviri dili': 'Invalid translation language',
        'Yakalama aktif degil': 'Capture is not active',
        'Yakalama beklemede; once Devam Et ile sesi acin.': 'Capture is waiting; press Resume to unmute audio.',
        'Önce ses yakalamayı başlatın': 'Start audio capture first',
        'Ses testi sürüyor.': 'Sound test in progress.',
        'Bu kayıt kimliği iptal edildi.': 'This recording id was cancelled.',
        'PTT için somut bir hedef dil seçin.': 'Pick a concrete target language for PTT.',
        'Mikrofon kaydı zaten devam ediyor.': 'Microphone recording already in progress.',
        'Önceki mikrofon kayıtları hâlâ işleniyor; lütfen kısa bir süre bekleyin.': 'Previous microphone recordings are still being processed; please wait a moment.',
        'Önceki mikrofon kayıtları hâlâ işleniyor.': 'Previous microphone recordings are still being processed.',
        'Kayit zaten devam ediyor veya onceki kayit henuz kapanmadi': 'Recording already in progress or the previous one has not closed yet',
        'Oturum sıfırlandı; kayıt işlenemedi.': 'Session was reset; the recording could not be processed.',
        'Model yüklü değil': 'No model loaded',
        'Ses anlaşılamadı': 'Speech could not be understood',
        'Mikrofon sesi işlenirken beklenmeyen bir hata oluştu.': 'An unexpected error occurred while processing microphone audio.',
        'language string olmali': 'language must be a string',
        'Önce bir ses cihazı seçin.': 'Select an audio device first.',
        'Canlı ses ölçümü henüz alınamadı; durdurup yeniden test edin.': 'Live audio level not available yet; stop and test again.',
        'Başka bir ses işlemi sürüyor.': 'Another audio operation is in progress.',
        'Bu cihazdan ses okunamıyor.': 'Cannot read audio from this device.',
        'Ses cihazına ulaşılamadı. Bağlantıyı ve seçili cihazı kontrol edin.': 'Audio device unreachable. Check the connection and the selected device.',
        'Uygulama yeniden başlatıldı. Güncel konuşmayı açıp tekrar deneyin.': 'The app was restarted. Reopen the current conversation and try again.',
        '1–4000 karakterlik metin ve geçerli kayıt sürümü gerekli.': 'Text of 1–4000 characters and a valid record version required.',
        'Bu kayıt artık bulunmuyor.': 'This record no longer exists.',
        'Bu alan karşı tarafın konuşmasını düzeltmek içindir.': "This field is for correcting the other party's speech.",
        'Kayıt başka bir yerde değişti. Güncel metni açıp tekrar deneyin.': 'The record was changed elsewhere. Open the current text and try again.',
        'Çeviri hazırlanamadı. Metin değiştirilmedi; yeniden deneyin.': 'Translation could not be prepared. The text was not changed; try again.',
        'Metin gerekli': 'Text required',
        'Metin çok uzun': 'Text too long',
        'Gecersiz AI saglayicisi': 'Invalid AI provider',
        'Geçersiz model': 'Invalid model',
        'AI saglayicisi baglantisi basarisiz': 'AI provider connection failed',
        'AI baglantisi dogrulanamadi. Anahtari ve internet baglantisini kontrol edin.': 'AI connection could not be verified. Check the key and your internet connection.',
        'Geçersiz cevap uzunluğu': 'Invalid answer length',
        'Geçersiz AI modu': 'Invalid AI mode',
        'Geçersiz cevap tonu': 'Invalid answer tone',
        'Geçersiz hedef dil': 'Invalid target language',
        'AI onerisi basarisiz': 'AI suggestion failed',
        'AI yanıtı beklenen biçimde alınamadı. Lütfen tekrar deneyin.': 'The AI response could not be parsed. Please try again.',
        'Çeviri yanıtı beklenen biçimde alınamadı. Lütfen tekrar deneyin.': 'The translation response could not be parsed. Please try again.',
        'Çeviri başarısız': 'Translation failed',
        'Ceviri basarisiz': 'Translation failed',
        'Bilinmeyen mode': 'Unknown mode',
        'AI servisi yanıt vermedi. Lütfen tekrar deneyin.': 'The AI service did not respond. Please try again.',
        'Bilinmeyen action': 'Unknown action',
        'Soru metin olmalı ve boş olmamalı': 'Question must be a non-empty string',
        'Seçili AI sağlayıcısı için API anahtarı gerekli': 'API key required for the selected AI provider',
        'Henuz kayit yok': 'No records yet',
        'AI yaniti alinamadi': 'Could not get an AI response',
        'Anahtar kaydedildi; bağlantı henüz doğrulanmadı.': 'Key saved; the connection has not been verified yet.',
        'Çeviri anahtarı kaldırıldı; sağlayıcı yapılandırılmamış.': 'Translation key removed; the provider is not configured.',

        // --- Son turlarda eklenen arayüz metinleri (F6; test_i18n_coverage.js denetler) ---
        // Ayarlar: vurgu, kimlik notu, cihaz listesi
        'Ayar kaydedilemedi': 'Could not save setting',
        'Ayar kaydedilemedi.': 'Could not save setting.',
        'Ayar kaydedilemedi. Yeniden dene.': 'Could not save setting. Try again.',
        'Ayar panelini daralt': 'Collapse settings panel',
        'Vurguyu büyük harfle göster': 'Show stress in capitals',
        'Açıkken okunuşta vurgulu hece BÜYÜK harfle yazılır (ör. araBA). Yalnız yeni cevap önerilerinde geçerlidir.': 'When on, the stressed syllable in the pronunciation is written in CAPITALS (e.g. araBA). Applies only to new reply suggestions.',
        'Kendin hakkında kısa not (ad, nereli, ne iş, konuşmanın amacı)': 'Short note about yourself (name, where you are from, job, purpose of the conversation)',
        'Ör. Adım Deniz, İzmirliyim, yazılımcıyım; otel rezervasyonu için konuşuyorum.': 'E.g. My name is Deniz, I am from Izmir, I am a software developer; I am calling about a hotel reservation.',
        'Bu not cevap önerisi için AI sağlayıcısına gönderilir.': 'This note is sent to the AI provider for reply suggestions.',
        'Not gönderilemedi (sunucu yanıt vermedi); bu cihazda saklandı.': 'Note could not be sent (server did not respond); saved on this device.',
        'Not sunucuya gönderilemedi; bu cihazda saklandı.': 'Note could not be sent to the server; saved on this device.',
        'Cihaz listesini yenile': 'Refresh device list',
        'Ses cihazi bulunamadi': 'No audio device found',
        // Söylemek istediğim / Benim cümlelerim / kalıplar
        'Söylemek istediğim şu': 'What I want to say',
        'Söylemek istediğim…': 'What I want to say…',
        'Söylemek istediğin (taslak)': 'What you want to say (draft)',
        'Söylemek istediğin Türkçe cümle': 'The Turkish sentence you want to say',
        "Türkçe yaz, Enter'a bas": 'Type in Turkish, press Enter',
        'Okunuşu göster': 'Show pronunciation',
        'Benim cümlelerim': 'My sentences',
        'Söylediğin cümleler bu bilgisayarda saklanır; Temizle bunları silmez.': 'Sentences you said are stored on this computer; Clear does not delete them.',
        'Tüm cümlelerimi sil': 'Delete all my sentences',
        'Kalıplarımı dışa aktar': 'Export my phrases',
        'İçe aktar': 'Import',
        'Kalıplara ekle': 'Add to phrases',
        'Kalıplarda': 'In phrases',
        '✓ Kalıplarda': '✓ In phrases',
        'Kalıbı kaldır': 'Remove phrase',
        'unut': 'forget',
        '✕ unut': '✕ forget',
        'Cümlelerini görmek için karşı tarafın dilini seç.': 'Choose the other party’s language to see your sentences.',
        'Cümlelerin alınamadı. Paneli kapatıp açarak tekrar dene.': 'Could not load your sentences. Close and reopen the panel to try again.',
        'liste alınamadı': 'could not load list',
        'Henüz yok. Bir cevabı söyledikten sonra “Söyledim” ile onayla.': 'Nothing yet. After saying a reply, confirm it with “I said it”.',
        'Cümleler silinemedi.': 'Could not delete sentences.',
        'Sunucu yanıt vermedi; cümle silinemedi.': 'Server did not respond; the sentence could not be deleted.',
        'Sunucu yanıt vermedi; cümleler silinemedi.': 'Server did not respond; sentences could not be deleted.',
        'Bu bilgisayarda saklanan tüm "Benim cümlelerim" kayıtları silinecek. Bu işlem geri alınamaz. Emin misiniz?': 'All "My sentences" records stored on this computer will be deleted. This cannot be undone. Are you sure?',
        'Dosya biçimi geçersiz.': 'Invalid file format.',
        'Dosya geçerli JSON değil.': 'The file is not valid JSON.',
        'Dosya çok büyük (en fazla 256 KB).': 'File is too large (max 256 KB).',
        'Kalıplar içe aktarılamadı.': 'Could not import phrases.',
        'Sık söylediğin': 'Frequently said',
        'Sık söylediğin cümleler': 'Frequently said sentences',
        // Cevap seçenekleri, okunuş ve okuma modu
        'Cevap': 'Reply',
        'Cevap seçenekleri': 'Reply options',
        'Cevap hazırlanıyor…': 'Preparing reply…',
        'Çeviri': 'Translation',
        'Yeni': 'New',
        '🇹🇷 Türkçe:': '🇹🇷 Turkish:',
        'Dinle 1×': 'Listen 1×',
        'Yavaş 0,7×': 'Slow 0.7×',
        'Anlamadı': 'Didn’t understand',
        'Karşı taraf anlamadı: aynı şeyi daha basit söyle': 'They didn’t understand: say the same thing more simply',
        'Karşı tarafa söylediysen onayla; gelecek öneriler bunu bilir': 'Confirm if you said it to the other party; future suggestions will take it into account',
        'Söylendi': 'Said',
        '✓ Söylendi': '✓ Said',
        '✓ Söyledim': '✓ I said it',
        'Kaydedildi: AI bunu söylediğini biliyor': 'Saved: the AI knows you said this',
        'Okunuş yaklaşık': 'Approximate pronunciation',
        'Okunuş yaklaşık (AI anahtarı yok)': 'Approximate pronunciation (no AI key)',
        'Okunuş üretilemedi (AI sağlayıcısı/anahtarı gerekli)': 'Pronunciation could not be generated (AI provider/key required)',
        'Çeviri hazır, okunuş üretilemedi (AI sağlayıcısı/anahtarı gerekli).': 'Translation ready; pronunciation could not be generated (AI provider/key required).',
        'Hazır. Okunuşu sesli oku; 1 ile okuma modunu aç.': 'Ready. Read the pronunciation aloud; press 1 to open reading mode.',
        'Okunuşu sesli oku, sonra ✓ Söyledim': 'Read the pronunciation aloud, then ✓ I said it',
        'Seçim değiştiği için sonuç gösterilmedi. Yeniden gönderebilirsin.': 'The result was not shown because the selection changed. You can send it again.',
        'İstek zaman aşımına uğradı. Tekrar dene.': 'Request timed out. Try again.',
        '1–4000 karakterlik bir metin yaz.': 'Enter text of 1–4000 characters.',
        'Kolay': 'Easy', 'Orta': 'Medium', 'Zor': 'Hard',
        'Prova': 'Rehearse',
        'Provayı durdur': 'Stop rehearsal',
        'Her okunuş grubunu yavaş söyler, tekrarlaman için bekler': 'Says each pronunciation group slowly and waits for you to repeat',
        'Tek grup': 'Single group',
        'Tam görünüm': 'Full view',
        'Okuma modunu kapat': 'Close reading mode',
        'Önceki okunuş grubu': 'Previous pronunciation group',
        'Sonraki okunuş grubu': 'Next pronunciation group',
        '← Önceki': '← Previous',
        'Sonraki →': 'Next →',
        '1–4 ile seçenek değiştir · Tek grupta Boşluk/→ sonraki, ← önceki · Prova sırasında Esc provayı durdurur · Esc ile kapat': 'Switch options with 1–4 · In single group, Space/→ next, ← previous · During rehearsal Esc stops it · Esc to close',
        // Canlı akış, gecikme ve hata durumları
        'Bekleniyor': 'Waiting',
        'Veri yok': 'No data',
        'Sistem sesi': 'System audio',
        'Ses geliyor': 'Audio coming in',
        'Sessizlik / sinyal yok': 'Silence / no signal',
        'Model yeni ses bekliyor': 'Model is waiting for new audio',
        'Ses yakalama durduruldu': 'Audio capture stopped',
        'Yakalama hata ile durdu': 'Capture stopped with an error',
        'Akış: açık': 'Streaming: on',
        'Akış: kapalı': 'Streaming: off',
        'hata': 'error',
        'Bilinmeyen hata': 'Unknown error',
        'Bilinmeyen sunucu hatası': 'Unknown server error',
        'API hatası:': 'API error:',
        // Overlay
        'Overlay penceresini kapat': 'Close overlay window',
        'Kartı kapat': 'Close card',
        'Otomatik cevap': 'Auto reply',
        'Overlay otomatik cevabı açık': 'Overlay auto reply on',
        'Overlay otomatik cevabı kapalı': 'Overlay auto reply off',
        'Ana pencerede otomatik cevap açık; overlay ayrıca istemez, ana pencerenin cevapları burada gösterilir': 'Auto reply is on in the main window; the overlay does not request separately and shows the main window’s replies here',
        'Ana pencerenin cevapları gösteriliyor; yenilemek için tekrar bas': 'Showing the main window’s replies; press again to refresh',
        'Anlamadım · yavaş söyler misin': 'I don’t understand · could you say it slowly',
        'Bu dil için hazır kalıp yok. Ana pencerede cevap dilini seç.': 'No ready phrases for this language. Choose the reply language in the main window.',
        'Bu dil için Windows sesi yüklü değil': 'No Windows voice is installed for this language',
        'Sesli okuma başlatılamadı': 'Could not start text-to-speech',
        'Bağlantı hatası; tekrar dene': 'Connection error; try again',
        'Diğer seçenekler geliyor…': 'More options coming…',
        'Yeniden söyleniş için önce karşı taraftan bir konuşma gerekli': 'A rephrase needs speech from the other party first',
        'Daha basit söyleniş isteniyor…': 'Requesting a simpler phrasing…',
        'Daha basit söyleniş hazırlanıyor…': 'Preparing a simpler phrasing…',
        'Öneri isteği yarıda kaldı; gelen seçenekler gösteriliyor': 'The suggestion request was interrupted; showing the options received',
        'Önce Ctrl+Shift+1–4 ile bir seçeneği büyüt': 'First enlarge an option with Ctrl+Shift+1–4',
        'Önce ana pencerede cevap dilini seç': 'First choose the reply language in the main window',
        'Çeviri zaman aşımına uğradı': 'Translation timed out',
        'Çeviri isteği başarısız; tekrar dene': 'Translation request failed; try again',
        'Başlıktan taşı, kenardan boyutlandır. Ctrl+Shift+O: göster/gizle. Ctrl+Shift+L: oyun kilidi; yalnız çeviri görünür. Ctrl+Shift+F1: “Anlamadım” kalıbı. 1–4: seçeneği büyüt, Boşluk/←→: okunuş grupları, Esc: kapat. Oyunda (tepsiden açılırsa): Ctrl+Shift+1–4 büyüt, 5 sonraki grup, 0 cevap iste, 9 Söyledim. Seçenek yokken 1–3 sık cümleyi açar. Kenarlıksız pencere modu önerilir.': 'Drag by the title bar, resize from the edges. Ctrl+Shift+O: show/hide. Ctrl+Shift+L: game lock; only the translation is visible. Ctrl+Shift+F1: “I don’t understand” phrase. 1–4: enlarge an option, Space/←→: pronunciation groups, Esc: close. In game (when opened from the tray): Ctrl+Shift+1–4 enlarge, 5 next group, 0 request a reply, 9 I said it. With no options, 1–3 opens a frequent sentence. Borderless window mode is recommended.',
        'Başlıktan taşı, kenardan boyutlandır. Ctrl+Shift+O: göster/gizle. Ctrl+Shift+L: oyun kilidi; yalnız çeviri görünür. Ctrl+Shift+F1: “Anlamadım” kalıbı. 1–4: seçeneği büyüt, Boşluk/←→: okunuş grupları, Esc: kapat. Oyunda (tepsiden açılırsa): Ctrl+Shift+1–4 büyüt, 5 sonraki grup, 0 cevap iste, 6 Söyledim, 7–9 sık cümle. 7–9: sık cümleyi aç. Kenarlıksız pencere modu önerilir.': 'Drag by the title bar, resize from the edges. Ctrl+Shift+O: show/hide. Ctrl+Shift+L: game lock; only the translation is visible. Ctrl+Shift+F1: “I don’t understand” phrase. 1–4: enlarge an option, Space/←→: pronunciation groups, Esc: close. In game (when opened from the tray): Ctrl+Shift+1–4 enlarge, 5 next group, 0 request a reply, 6 I said it, 7–9 frequent sentence. 7–9: open a frequent sentence. Borderless window mode is recommended.',

        // --- Tur 7-9 metinleri ---
        // Ortam ve seçenek sayısı
        'Ortam': 'Setting',
        'Yok': 'None',
        'Restoran': 'Restaurant',
        'Otel': 'Hotel',
        'Doktor': 'Doctor',
        'Alışveriş': 'Shopping',
        'Yolculuk': 'Travel',
        'İş': 'Work',
        'Oyun sohbeti': 'Game chat',
        'Cevap önerileri bu ortama uygun hazırlanır.': 'Reply suggestions are tailored to this setting.',
        'Seçenek sayısı': 'Number of options',
        '2 (daha hızlı)': '2 (faster)',
        '2 seçenek daha az bekletir ve daha az AI kredisi harcar.': '2 options mean less waiting and fewer AI credits.',
        // Durum ve kredi göstergesi
        'Geçersiz durum yanıtı': 'Invalid status response',
        'Sunucu durumu alınamadı. Bağlantıyı kontrol edip sayfayı yenileyin.': 'Could not get the server status. Check the connection and reload the page.',
        'Sayaçlar yeni yakalama oturumunda sıfırlanır.': 'Counters reset with each new capture session.',
        // Okunuş düzeltme ve oturum özeti
        'düzelt': 'edit',
        '✎ düzelt': '✎ edit',
        'Okunuşu düzelt': 'Correct pronunciation',
        'Okunuşu elle düzelt; düzeltme terim sözlüğüne eklenir': 'Correct the pronunciation manually; the correction is added to the glossary',
        'Bu seçeneğin çeviri metni yok; okunuş kaydedilemez.': 'This option has no translated text; the pronunciation cannot be saved.',
        'Okunuş boş olamaz.': 'Pronunciation cannot be empty.',
        'Sözlük kaydı kabul edilmedi (sınır ya da yinelenen kaynak olabilir).': 'The glossary entry was rejected (limit reached or duplicate source).',
        'Okunuş düzeltmesi sözlüğe eklendi; editördeki kaydedilmemiş değişiklikleri kaydederseniz o kaydın üzerine yazılır.': 'The pronunciation correction was added to the glossary; saving unsaved changes in the editor will overwrite that entry.',
        'Okunuş düzeltildi ve sözlüğe eklendi': 'Pronunciation corrected and added to the glossary',
        'Özeti kapat': 'Close summary',
        'Dışa aktar (JSON)': 'Export (JSON)',
        // Süzülen metin, çeviri servisi, dil kilidi
        'geri al': 'undo',
        'Geri al': 'Undo',
        '↩ geri al': '↩ undo',
        'Tıkla: geri al': 'Click: undo',
        'Geri alınıyor…': 'Restoring…',
        'Geri alınamadı': 'Could not restore',
        'Süzülen metin geri alınamadı': 'Could not restore the filtered text',
        'Halüsinasyon filtresi henüz metin süzmedi': 'The hallucination filter has not filtered any text yet',
        'Çeviri servisi': 'Translation service',
        'Kilitle': 'Lock',
        'Dil kilidi önerisini kapat': 'Dismiss language lock suggestion',
        // Prova ve overlay
        "Prova için Türkçe ses bulunamadı (Windows Ayarlar → Zaman ve Dil → Konuşma'dan Türkçe ses ekleyin)": 'No Turkish voice found for rehearsal (add a Turkish voice under Windows Settings → Time & Language → Speech)',
        'Bu numarada sık cümle yok': 'No frequent sentence on this number'
    });

    // Electron ana sureci (tepsi menusu, hata kutulari) DOM'a girmez. Arayuz
    // dili degisince renderer bu tabloyu ana surece yollar; main.js metni
    // anahtarla arar, '{0}' yerine degiskeni koyar, bulamazsa Turkce kalir.
    const MAIN_PROCESS_EN = Object.freeze({
        'Mini Overlay Göster/Gizle': 'Show/Hide Mini Overlay',
        'Oyun Çevirisi Göster/Gizle (Ctrl+Shift+O)': 'Show/Hide Game Translation (Ctrl+Shift+O)',
        'Overlay kısayolu alınamadı (Ctrl+Shift+O)': 'Overlay shortcut unavailable (Ctrl+Shift+O)',
        'Overlay oyun kilidi (Ctrl+Shift+L)': 'Overlay game lock (Ctrl+Shift+L)',
        'Anlamadım / tekrar eder misin': 'I don’t understand / could you repeat',
        'Ctrl+Shift+F1: tekrar eder misin': 'Ctrl+Shift+F1: could you repeat',
        'Anlamadım / tekrar eder misin ({0})': 'I don’t understand / could you repeat ({0})',
        'Anlamadım / tekrar eder misin (kısayol alınamadı)': 'I don’t understand / could you repeat (shortcut unavailable)',
        'Overlay oyun tuşları (Ctrl+Shift+1–4 büyüt, 5 sonraki grup, 0 cevap iste, 6 Söyledim, 7–9 sık cümle)': 'Overlay game keys (Ctrl+Shift+1–4 enlarge, 5 next group, 0 request reply, 6 I said it, 7–9 frequent sentence)',
        'Alınamayan oyun tuşları: {0}': 'Unavailable game keys: {0}',
        'Oyun tuşları alındı': 'Game keys registered',
        'Yakalama PTT — seçili ses kaynağı ({0})': 'Capture PTT — selected audio source ({0})',
        'Whisper Pro — Yakalama PTT AKTİF': 'Whisper Pro — Capture PTT ACTIVE',
        'Arayüz Çöktü': 'Interface Crashed',
        'Arayüz süreci beklenmedik şekilde sonlandı (Sebep: {0}). Uygulama kapatılacak.': 'The interface process ended unexpectedly (reason: {0}). The app will close.',
        'Sunucu Hazır Değil': 'Server Not Ready',
        'Overlay açmadan önce ana pencerenin yüklenmesini bekleyin.': 'Wait for the main window to load before opening the overlay.',
        'Kısayol Kaydedilemedi': 'Shortcut Could Not Be Registered',
        'Ctrl+Shift+0–9 başka bir uygulama tarafından kullanılıyor olabilir.': 'Ctrl+Shift+0–9 may be in use by another application.',
        '{0} kısayolu başka bir uygulama tarafından kullanılıyor olabilir.': 'The {0} shortcut may be in use by another application.',
        'Yakalama PTT': 'Capture PTT',
        'Dosya': 'File', 'Çıkış': 'Exit', 'Görünüm': 'View', 'Pencereyi Göster/Gizle': 'Toggle Window',
        'Yenile': 'Reload',
        'Geliştirici Araçları': 'Developer Tools', 'Yardım': 'Help', 'Hakkında': 'About',
        'Port Kullanımda': 'Port In Use',
        'Port {0} başka bir uygulama tarafından kullanılıyor. Whisper Pro güvenlik nedeniyle o uygulamaya bağlanmadı.': 'Port {0} is used by another application. For security, Whisper Pro did not connect to it.',
        'Python Bağımlılıkları Bulunamadı': 'Python Dependencies Not Found',
        'Whisper Pro için gerekli Python ortamı bulunamadı. Proje içindeki .venv klasörünü koruyun veya WHISPER_PYTHON ile doğru python.exe yolunu belirtin.': 'The Python environment required by Whisper Pro was not found. Keep the project’s .venv folder or set the correct python.exe path with WHISPER_PYTHON.'
    });

    function mainProcessTable(language = currentLanguage) {
        return { language, strings: language === 'en' ? MAIN_PROCESS_EN : {} };
    }

    // Preload koprusu varsa (window.electronAPI.setUiLanguage) ana surece bildir;
    // tarayicida ya da kopru yokken sessizce gecer.
    function notifyMainProcess() {
        try {
            const bridge = window.electronAPI;
            if (bridge && typeof bridge.setUiLanguage === 'function') bridge.setUiLanguage(mainProcessTable());
        } catch (_) { /* ana surec bildirimi arayuzu bozmamali */ }
    }

    const ATTRIBUTE_NAMES = ['placeholder', 'title', 'aria-label'];
    const CONTENT_CLASSES = new Set([
        'transcription-original', 'transcription-translation', 'speaker-turn-text', 'translation-text', 'reply-option-native',
        'reply-option-pronunciation', 'reply-option-meaning-text', 'reading-okunus',
        'reading-translation', 'reading-meaning', 'quick-phrase-choice',
        'okunus-text', 'reply-text', 'response-text',
        // "Benim cümlelerim" kartlari kullanicinin kaydettigi cumleleri tasir.
        'said-phrase-text', 'said-phrase-meaning',
        // Canli onizleme, oturum ozeti, cevap secimi ve overlay icerikleri
        'partial-stable', 'partial-draft', 'partial-preview', 'session-said-text',
        'session-said-meaning', 'reply-choice', 'transcript-text', 'okunus-label',
        'cockpit-okunus', 'group-current', 'speaker-badge', 'ai-chat-result'
    ]);
    // Icerik kapsayicisi: atasi bu seciciye uyan metin/oznitelik cevrilmez.
    const CONTENT_SELECTOR = [...CONTENT_CLASSES].map(name => `.${name}`)
        .concat(['#phraseStrip button', '[data-i18n-ignore]']).join(', ');
    // Icerik icindeki arayuz parcalari: en yakin eslesme bunlardan biriyse
    // (dugme, etiket, numara) cevrilir. UI_FORCE ayni elemanda icerik
    // sinifiyla birlikte olsa bile kazanir.
    const UI_FORCE_CLASSES = ['speaker-unknown-label', 'card-warning'];
    const UI_FORCE_SELECTOR = UI_FORCE_CLASSES.map(name => `.${name}`).join(', ');
    const UI_SELECTOR = 'button, label, .translation-label, .response-label, .reply-detail-label, '
        + '.group-meta, .opt-num, .reply-choice-number, [data-i18n-ui]';
    const GUARD_SELECTOR = `${UI_FORCE_SELECTOR}, ${CONTENT_SELECTOR}, ${UI_SELECTOR}`;
    const translatedNodes = new Set();
    const translatedAttributes = new Map();
    let currentLanguage = DEFAULT_LANGUAGE;

    function storage() {
        return window.whisperStorage || window.localStorage;
    }

    function normalizeLanguage(value) {
        const language = String(value || '').toLowerCase();
        return supported.has(language) ? language : DEFAULT_LANGUAGE;
    }

    function preserveSpacing(source, translated) {
        const leading = source.match(/^\s*/)?.[0] || '';
        const trailing = source.match(/\s*$/)?.[0] || '';
        return leading + translated + trailing;
    }

    function translatePattern(value) {
        // 'gpt-5 - Kararlı Büyük' gibi 'isim - etiket' birlesiklerinde sag
        // tarafi sozlukten/desenden coz (sol taraf model/id olarak kalir).
        const dash = value.match(/^(.+?) - (.+)$/);
        if (dash) {
            const right = EN[dash[2]] || translatePattern(dash[2]);
            // Sol taraf da desen taşıyabilir ('model (Önerilen)'): yalniz sag
            // tarafi cevirmek kompoze etiketi kismen Turkce birakirdi.
            const left = EN[dash[1]] || translatePattern(dash[1]) || dash[1];
            if ((right && right !== dash[2]) || left !== dash[1]) {
                return `${left} - ${right || dash[2]}`;
            }
        }
        const patterns = [
            // Backend degiskenli hata metinleri.
            [/^(\w+) boolean olmalı$/u, '$1 must be a boolean'],
            [/^(\w+) gerekli$/u, '$1 is required'],
            [/^(\w+) geçersiz tip$/u, '$1 has an invalid type'],
            [/^(\w+) çok uzun$/u, '$1 is too long'],
            [/^(\w+) geçersiz değer$/u, '$1 has an invalid value'],
            [/^AI (\d+) saniyede yanıt vermedi\. Lütfen tekrar deneyin\.$/u, 'The AI did not respond within $1 seconds. Please try again.'],
            [/^DeepL kullanım bilgisi alınamadı \(HTTP (\d+)\)$/u, 'Could not get DeepL usage information (HTTP $1)'],
            [/^Mikrofon açılamadı: ([\s\S]+)$/u, 'Could not open the microphone: $1'],
            [/^note en fazla (\d+) karakterlik metin olmalı$/u, 'note must be text of at most $1 characters'],
            [/^([\s\S]+) — AI çeviri anahtarı ekleyin\.$/u, '$1 — add an AI translation key.'],
            [/^Tamamlanan: (\d+) · Belirsiz: (\d+) · Hata: (\d+) · Meşgul atlama: (\d+)(?: · Son çıkarım: (\d+) ms)?$/u, (match, done, unknown, failed, busy, last) => `Completed: ${done} · Unknown: ${unknown} · Failed: ${failed} · Busy skips: ${busy}${last ? ` · Last inference: ${last} ms` : ''}`],
            [/^· Son çıkarım: (\d+) ms/u, '· Last inference: $1 ms'],
            [/^(.+?) \(Önerilen\)$/, '$1 (Recommended)'],
            [/^(\d+)\/3 hazır$/, '$1/3 ready'],
            [/^(\d+) seçenek hazır$/, '$1 suggestions ready'],
            [/^(\d+) kayıt$/, '$1 records'],
            [/^Konuşmacı (\d+)$/, 'Speaker $1'],
            [/^Seçenek (\d+)$/, 'Option $1'],
            [/^Model · (.+)$/, 'Model · $1'],
            [/^Ses · (.+)$/, 'Audio · $1'],
            [/^(\d+) kayıt (TXT|SRT|JSON) olarak indirildi$/, '$1 records downloaded as $2'],
            [/^(\w+) boolean olmalı$/, '$1 must be a boolean'],
            [/^(\d+) kayıt önceki yakalama oturumlarına ait$/, '$1 records belong to earlier capture sessions'],
            [/^(\d+) kaydın ölçülmüş zamanı yok$/, '$1 records have no measured time'],
            [/^SRT yalnız son yakalama oturumunu içerir \((\d+) altyazı\); (.+)\. Tümü için TXT\/JSON kullan\.$/u,
                (match, count, parts) => `SRT contains only the latest capture session (${count} subtitles); ${parts.split(', ').map(part => part
                    .replace(/^(\d+) kayıt önceki yakalama oturumlarına ait$/, '$1 records belong to earlier capture sessions')
                    .replace(/^(\d+) kaydın ölçülmüş zamanı yok$/, '$1 records have no measured time')).join(', ')}. Use TXT/JSON for everything.`],
            [/^Sesin anlaşıldı \("([\s\S]*)"\) ama çeviri alınamadı\. Metni yazarak çevirmeyi yeniden deneyebilirsin\.$/u,
                'Your speech was understood ("$1") but the translation failed. You can retry by typing the text.'],
            [/^(\d+) sonuç bulundu$/, '$1 results found'],
            [/^Bu oturum: (.+) token$/, 'This session: $1 tokens'],
            [/^(\d+) terim sözlüğe kaydedildi$/, '$1 terms saved to glossary'],
            [/^(\d+)\. seçeneği kalıplara kaydet$/, 'Save option $1 to phrases'],
            [/^(\d+)\. seçeneği sesli dinle$/, 'Play option $1 aloud'],
            [/^Cevap seçenekleri \(tıkla → okunuş, ya da 1-(\d+) tuşları\)$/, 'Reply options (click → pronunciation, or keys 1-$1)'],
            [/^Cevap seçenekleri \(tıklayarak kopyalayabilirsin, ya da 1-(\d+) tuşları\)$/, 'Reply options (click to copy, or keys 1-$1)'],
            [/^(\d+) seçenek · nihai (\d+) ms$/, '$1 options · final $2 ms'],
            [/^(.+) modeli başarıyla yüklendi \((.+)\)$/, '$1 model loaded successfully ($2)'],
            [/^(.+) modeli yükleniyor\.\.\.$/, 'Loading $1 model…'],
            [/^Hazır - (.+)$/, 'Ready - $1'],
            [/^ASR p95 (.+) · Çeviri p95 (.+) · Kuyruk (\d+)$/, 'ASR p95 $1 · Translation p95 $2 · Queue $3'],
            [/^ASR p95: (.+)\. Çeviri p95: (.+)\. Bekleyen ses: (\d+)\.$/, 'ASR p95: $1. Translation p95: $2. Pending audio: $3.'],
            [/^Alt PTT başlatılamadı: (.+)$/, 'Alt PTT could not be started: $1'],
            [/^Alt PTT hatası: (.+)$/, 'Alt PTT error: $1'],
            [/^Alt PTT isteği başarısız \(HTTP (\d+)\)$/, 'Alt PTT request failed (HTTP $1)'],
            [/^PTT isteği başarısız \(HTTP (\d+)\)$/, 'PTT request failed (HTTP $1)'],
            [/^Lütfen (.+) çeviri API key girin$/, 'Enter the $1 translation API key'],
            [/^Model yüklenemedi: (.+)$/, 'Model failed to load: $1'],
            [/^Sözlük kaydedilemedi: (.+)$/, 'Glossary could not be saved: $1'],
            [/^Sıfırlama hatası: (.+)$/, 'Reset error: $1'],
            [/^Konuşmanın bitmesi bekleniyor · eşik (.+) sn$/, 'Waiting for speech to end · threshold $1 s'],
            [/^(.+) · kapalı$/, '$1 · off'],
            [/^(.+) · geçmiş görünümden kaldırıldı$/, '$1 · removed from history view'],
            [/^\(girdi (\d+) · çıktı (\d+)(.*)$/, '(input $1 · output $2$3'],
            [/^(.+)\. (.+); sırada (\d+) ses\. (.+); sırada (\d+) çeviri\.$/, '$1. $2; $3 audio queued. $4; $5 translations queued.'],
            [/^Hazır — (.+)$/, 'Ready — $1'],
            [/^Gerekli — (.+)$/, 'Required — $1'],
            [/^(\d+) kayıt (.+) olarak indirildi$/, '$1 records downloaded as $2'],
            [/^Çeviri \((.+)\)(:?)$/, 'Translation ($1)$2'],
            [/^(.+) GPU.da yüklenemedi; CPU kullanılıyor$/, '$1 failed to load on GPU; using CPU'],
            [/^(\d+) konuşma$/, '$1 utterances'],
            [/^Canlı taslak · henüz kesinleşmedi(.+)$/, 'Live draft · not final yet$1'],
            [/^İlk seçenek (\d+) ms$/, 'First option $1 ms'],
            [/^Eşleşme bulunamadı \((\d+)\/(\d+)\)$/, 'No match found ($1/$2)'],
            [/^Karşı tarafın dili ayarlandı: (.+)$/, 'Other party language set: $1'],
            [/^(\d+) seçenek · (.+)$/, '$1 options · $2'],
            [/^Öneri süresi (.+) ms$/, 'Suggestion time $1 ms'],
            // --- Backend f-string mesajlari: degisken ek korunur ---
            [/^([A-Za-z_]+) gerekli$/, '$1 required'],
            [/^([A-Za-z_]+) geçersiz tip$/, 'Invalid type for $1'],
            [/^([A-Za-z_]+) çok uzun$/, '$1 is too long'],
            [/^([A-Za-z_]+) geçersiz değer$/, 'Invalid value for $1'],
            [/^Ses cihazı açılamadı veya okunamadı: (.+)$/, 'Audio device could not be opened or read: $1'],
            [/^Mikrofon açılamadı: (.+)$/, 'Could not open microphone: $1'],
            [/^Desteklenmeyen dil: (.+)$/, 'Unsupported language: $1'],
            [/^(.+) API key kaydedildi$/, '$1 API key saved'],
            [/^(\d+) terim etkin\.$/, '$1 terms active.'],
            [/^Kaydedilemedi: (.+)$/, 'Could not save: $1'],
            [/^Sözlük başka bir pencerede güncellendi; kaydederseniz o değişikliklerin üzerine yazılır\.$/, 'The glossary was updated in another window; saving will overwrite those changes.'],
            // --- F6: değişken içeren yeni arayüz metinleri ---
            [/^Hata: ([\s\S]+)$/u, (match, detail) => `Error: ${inner(detail)}`],
            [/^API hatası: ([\s\S]+)$/u, (match, detail) => `API error: ${inner(detail)}`],
            [/^Dil değiştirilemedi: ([\s\S]+)$/u, (match, detail) => `Language could not be changed: ${inner(detail)}`],
            [/^Cevap tonu kaydedildi: (.+)$/u, (match, tone) => `Reply tone saved: ${inner(tone)}`],
            [/^Cevap (\d+)$/, 'Reply $1'],
            [/^Benim Sesim \(TR → (.+)\)$/u, 'My Voice (TR → $1)'],
            [/^(.+) \(otomatik\)$/u, (match, label) => `${inner(label)} (auto)`],
            [/^(.+) Cevap seçenekleri \(tıkla → okunuş, ya da 1-(\d+) tuşları\)$/u,
                (match, label, count) => `${inner(label)} reply options (click → pronunciation, or keys 1-${count})`],
            [/^(.+) Cevap seçenekleri \(tıklayarak kopyalayabilirsin, ya da 1-(\d+) tuşları\)$/u,
                (match, label, count) => `${inner(label)} reply options (click to copy, or keys 1-${count})`],
            [/^(\d+) hece, (\d+) kelime(?:, (\d+) zor ünsüz kümesi)?$/u,
                (match, syllables, words, clusters) => `${syllables} syllables, ${words} words${clusters ? `, ${clusters} hard consonant clusters` : ''}`],
            [/^Okuma zorluğu: (.+?) \((.+)\)$/u, (match, level, detail) => `Reading difficulty: ${inner(level)} (${inner(detail)})`],
            [/^(\d+)\. seçeneği yavaş dinle$/u, 'Play option $1 slowly'],
            [/^(\d+)\/(\d+) · Boşluk\/→ sonraki, ← önceki$/u, '$1/$2 · Space/→ next, ← previous'],
            [/^Bu dilde en fazla (\d+) kalıp tutulur\. Yenisini eklemek için önce bir kalıbı kaldır\.$/u,
                'Up to $1 phrases are kept per language. Remove one before adding a new one.'],
            [/^(\d+) kalıp içe aktarıldı\.(?: (.+)\.)?$/u, (match, added, notes) => `${added} phrases imported.${notes ? ` ${notes.split('; ').map(note => note
                .replace(/^(\d+) geçersiz kayıt atlandı$/u, '$1 invalid records skipped')
                .replace(/^(\d+) kalıp dil başına (\d+) sınırı nedeniyle eklenmedi$/u, '$1 phrases not added due to the $2-per-language limit')).join('; ')}.` : ''}`],
            [/^(\d+) cümle silindi\.$/u, '$1 sentences deleted.'],
            [/^(.+) kalıbını kaldır$/u, 'Remove phrase: $1'],
            [/^(.+) cümlesini unut$/u, 'Forget sentence: $1'],
            [/^([▲◆●]) (.+?) · p95 (\d+) ms$/u, (match, mark, label, ms) => `${mark} ${inner(label)} · p95 ${ms} ms`],
            [/^(.+) · (-?\d+) dBFS$/u, (match, label, db) => `${inner(label)} · ${db} dBFS`],
            [/^(\d+(?:[.,]\d+)?) sn$/, '$1 s'],
            [/^ASR (.+?) · AI (ilk )?(.+)$/u, (match, asr, first, ai) => `ASR ${seconds(asr)} · AI ${first ? 'first ' : ''}${seconds(ai)}`],
            [/^Gecikme p50\/p95 · Transkripsiyon (.+?)(?: · AI ilk seçenek (.+?))? · AI toplam (.+)$/u,
                (match, asr, first, total) => `Latency p50/p95 · Transcription ${seconds(asr)}${first ? ` · AI first option ${seconds(first)}` : ''} · AI total ${seconds(total)}`],
            [/^Akış: kapalı \(≈(\d+) dk sonra yeniden denenecek\)$/u, 'Streaming: off (retrying in ≈$1 min)'],
            // --- Tur 7-9: kredi göstergesi, süzülen metin, DeepL durumu, dil kilidi ---
            [/^AI: (\d+) çağrı · (\d+) ücretsiz$/u, 'AI: $1 calls · $2 free'],
            [/^((?:AI: \d+ çağrı · \d+ ücretsiz)|(?:Süzülen: \d+))\. ([\s\S]+)$/u,
                (match, head, rest) => `${inner(head)}. ${rest.split('. ').map(inner).join('. ')}`],
            [/^Ücretli AI çağrısı: (\d+) · Önbellek: (\d+) · Tekrar kullanım: (\d+)$/u, 'Paid AI calls: $1 · Cache: $2 · Reused: $3'],
            [/^Token: giriş (\S+) · çıkış (\S+)( \(tahmini\))?$/u,
                (match, input, output, estimated) => `Tokens: input ${input} · output ${output}${estimated ? ' (estimated)' : ''}`],
            [/^Süzülen: (\d+)$/u, 'Filtered: $1'],
            [/^Halüsinasyon filtresi · (.+)$/u, 'Hallucination filter · $1'],
            [/^süzüldü: ([\s\S]*)$/u, 'filtered: $1'],
            [/^Süzülen metni geri al: ([\s\S]+)$/u, 'Restore filtered text: $1'],
            [/^Süzülen metin geri alınamadı: ([\s\S]+)$/u, (match, detail) => `Could not restore the filtered text: ${inner(detail)}`],
            [/^Tıkla: geri al \((.+)\)$/u, 'Click: undo ($1)'],
            [/^(.+) kotası doldu; çeviriler kota yenilenene ya da servis değişene kadar gelmeyecek\.$/u,
                (match, name) => `${inner(name)} quota exhausted; translations will not arrive until the quota renews or the service changes.`],
            [/^(.+) anahtarı geçersiz; Ayarlar → Çeviri Servisi'nden anahtarı kontrol et\.$/u,
                (match, name) => `${inner(name)} key is invalid; check the key under Settings → Translation Service.`],
            [/^(.+) kısa süreliğine hız sınırında; (?:≈(\d+) sn sonra|biraz sonra) yeniden denenecek\.$/u,
                (match, name, wait) => `${inner(name)} is briefly rate-limited; retrying ${wait ? `in ≈${wait} s` : 'shortly'}.`],
            [/^Kalan kota: (.+) \/ (.+) karakter \(%(\d+)\)$/u, 'Remaining quota: $1 / $2 characters ($3%)'],
            [/^Erken kesim ayarı kaydedilemedi: (.+)$/u, (match, detail) => `Could not save the early cut setting: ${inner(detail)}`],
            [/^Erken kesim: (\d+)$/u, 'Early cuts: $1'],
            [/^Zaman aşımı: (\d+) seçenek \(liste eksik olabilir\)$/u, 'Timed out: $1 options (list may be incomplete)'],
            [/^1–(\d+) karakter arasında Türkçe bir cümle yaz\.$/u, 'Write a Turkish sentence of 1–$1 characters.'],
            [/^Süzülen metin şimdi geri alınamıyor: (.+)$/u, (match, detail) => `Filtered text cannot be restored now: ${inner(detail)}`],
            [/^(.+) kotası doldu; AI çevirisine geçildi\.$/u, (match, name) => `${inner(name)} quota exceeded; switched to AI translation.`],
            [/^(.+) anahtarı geçersiz; AI çevirisine geçildi\. Anahtarı Ayarlar → Çeviri Servisi.nden kontrol et\.$/u, (match, name) => `${inner(name)} key is invalid; switched to AI translation. Check the key under Settings → Translation Service.`],
            [/^\(≈(\d+) sn\)$/u, '(≈$1 s)'],
            [/^(\d+) süzüldü \((.+)\)$/u, (match, n, detail) => `${n} filtered (${inner(detail)})`],
            [/^(\d+) ücretli · (\d+) ücretsiz$/u, '$1 paid · $2 free'],
            [/^Giriş dilini (.+) olarak kilitle \(daha hızlı ve isabetli\)$/u,
                (match, label) => `Lock the input language to ${inner(label)} (faster and more accurate)`],
            // --- Okunuş düzeltme, oturum özeti, seçenek sayısı ---
            [/^(\d+)\. seçeneğin okunuşunu düzelt$/u, 'Correct the pronunciation of option $1'],
            [/^Bu oturumda söylediklerin \((\d+)\)$/u, 'What you said this session ($1)'],
            [/^Okunuş en fazla (\d+) karakter olabilir\.$/u, 'Pronunciation can be at most $1 characters.'],
            [/^Bu cümle sözlük için çok uzun \(en fazla (\d+) karakter\); düzeltme yalnız bu ekranda kalır\.$/u,
                'This sentence is too long for the glossary (max $1 characters); the correction stays on this screen only.'],
            [/^Terim sözlüğü dolu \(en fazla (\d+) satır\)\. Ayarlar → Terim Sözlüğü'nden birkaç satır silip tekrar dene\.$/u,
                'The glossary is full (max $1 lines). Delete a few lines under Settings → Glossary and try again.'],
            [/^1–(\d+) ile okuma modunu aç · Esc ile kapat$/u, 'Press 1–$1 to open reading mode · Esc to close'],
            [/^1–(\d+) ile seçenek değiştir · Tek grupta Boşluk\/→ sonraki, ← önceki · Prova sırasında Esc provayı durdurur · Esc ile kapat$/u,
                'Switch options with 1–$1 · In single group, Space/→ next, ← previous · During rehearsal Esc stops it · Esc to close'],
            [/^(\d+) seçenek hazır · (Ctrl\+Shift\+[\d–]+)$/u, '$1 suggestions ready · $2']
        ];
        for (const [pattern, replacement] of patterns) {
            if (pattern.test(value)) return value.replace(pattern, replacement);
        }
        return null;
    }

    // Desen icindeki degisken parcayi (etiket, hata ayrintisi) de cevirmeyi dener;
    // cevrilemeyen parca (model adi, sunucu metni) oldugu gibi kalir.
    function inner(text) {
        return EN[text] || translatePattern(text) || translateEmojiPrefixed(text) || text;
    }

    // Gecikme degerlerindeki Turkce 'sn' birimini 's' yapar ('1.2 sn/850 ms').
    function seconds(text) {
        return text.replace(/(\d) sn\b/g, '$1 s');
    }

    // '📝 Çevir' gibi emoji + metin dugme etiketleri: emoji onekini ayirip
    // sozlukte/pattern'de yalniz cekirdek metni ara; bulunursa emoji korunarak
    // sonuc kurulur ('📝 Translate'). Saf emoji ('🗑️') metin icermedigi icin
    // degismez; sozlukte tam emoji'li anahtar varsa o eslesme yine ustte.
    function translateEmojiPrefixed(trimmed) {
        // Bayrak (bolgesel gosterge cifti, '\uD83C\uDDEF\uD83C\uDDF5') ve \u2713/\u2715 isaretleri de onek sayilir.
        const match = trimmed.match(/^(\p{Regional_Indicator}{2}|[\u2713\u2715]|\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*(.+)$/u);
        if (!match) return null;
        const core = EN[match[2]] || translatePattern(match[2]);
        return core ? `${match[1]} ${core}` : null;
    }

    function translateString(value) {
        if (currentLanguage !== 'en' || typeof value !== 'string') return value;
        const trimmed = value.trim();
        if (!trimmed) return value;
        const translated = EN[trimmed] || translatePattern(trimmed) || translateEmojiPrefixed(trimmed)
            || translateLines(trimmed);
        return translated ? preserveSpacing(value, translated) : value;
    }

    // Cok satirli title ('Gecikme ...\nAkış: açık') tek anahtarla eslesmez:
    // her satir ayri cevrilir; hicbiri degismezse null doner.
    function translateLines(trimmed) {
        if (!trimmed.includes('\n')) return null;
        const lines = trimmed.split('\n');
        const next = lines.map(line => {
            const core = line.trim();
            const hit = core && (EN[core] || translatePattern(core) || translateEmojiPrefixed(core));
            return hit ? preserveSpacing(line, hit) : line;
        });
        return next.some((line, index) => line !== lines[index]) ? next.join('\n') : null;
    }

    // Eleman kullanici/urun icerigi tasiyan bir kapsayicinin icinde mi?
    // Yalniz dogrudan ebeveyne bakmak yetmiyordu: '<div class="transcription-
    // translation"><div>Tamam</div>' gibi sarili icerik 'Okay' oluyordu.
    // forAttribute: TEXTAREA'nin placeholder'i arayuz metnidir, yalniz
    // icindeki metin dugumu icerik sayilir.
    function contentElement(element, forAttribute = false) {
        if (!element) return false;
        if (!forAttribute && ['SCRIPT', 'STYLE', 'TEXTAREA'].includes(element.tagName)) return true;
        if (element.hasAttribute?.('data-i18n-ignore')) return true;
        const classes = element.classList;
        if (classes && UI_FORCE_CLASSES.some(name => classes.contains(name))) return false;
        if (classes && [...CONTENT_CLASSES].some(name => classes.contains(name))) return true;
        const marker = typeof element.closest === 'function' ? element.closest(GUARD_SELECTOR) : null;
        if (!marker) return false;
        // matches yoksa (eksik DOM) temkinli davran: icerik say.
        if (typeof marker.matches !== 'function') return true;
        if (marker.matches(UI_FORCE_SELECTOR)) return false;
        return marker.matches(CONTENT_SELECTOR);
    }

    function contentNode(node) {
        return contentElement(node?.parentElement);
    }

    function translateTextNode(node) {
        if (!node || node.nodeType !== Node.TEXT_NODE || contentNode(node)) return;
        if (node.__whisperI18nValue === node.data) {
            // Ayrilmis iken izlemesi silinip sonra geri eklenen dugum: sahiplik
            // hala bizdeyse kaydi tazele ki TR'ye donuste orijinal yazilabilsin.
            if (node.__whisperI18nOriginal != null) translatedNodes.add(node);
            return;
        }
        const next = translateString(node.data);
        if (next === node.data) return;
        node.__whisperI18nOriginal = node.data;
        node.__whisperI18nValue = next;
        translatedNodes.add(node);
        node.data = next;
    }

    function translateAttribute(element, name) {
        if (!element?.hasAttribute?.(name) || element.hasAttribute('data-i18n-ignore')) return;
        // Icerik kapsayicisindaki title/aria-label kullanicinin cumlesini tasir
        // (sik cumle seridi gibi). Dugmeler arayuz sayilir; kalipli etiketin
        // ('… kalıbını kaldır') yalniz sabit kismi desenle cevrilir.
        if (contentElement(element, true)) return;
        const current = element.getAttribute(name);
        const record = translatedAttributes.get(element)?.[name];
        if (record?.translated === current) return;
        const stash = element.__whisperI18nAttrRec?.[name];
        if (stash?.translated === current) {
            // Geri eklenen dugum: kayit haritadan silinmisti, eleman uzerindeki
            // saklamadan yeniden kur (orijinal deger korunur).
            const values = translatedAttributes.get(element) || {};
            values[name] = stash;
            translatedAttributes.set(element, values);
            return;
        }
        const next = translateString(current);
        if (next === current) return;
        const values = translatedAttributes.get(element) || {};
        values[name] = {original: current, translated: next};
        translatedAttributes.set(element, values);
        element.__whisperI18nAttrRec = values;
        element.setAttribute(name, next);
    }

    function localizeTree(root) {
        if (!root) return;
        if (root.nodeType === Node.TEXT_NODE) {
            translateTextNode(root);
            return;
        }
        if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
        if (root.nodeType === Node.ELEMENT_NODE) {
            for (const name of ATTRIBUTE_NAMES) translateAttribute(root, name);
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.nodeType === Node.TEXT_NODE) translateTextNode(node);
            else for (const name of ATTRIBUTE_NAMES) translateAttribute(node, name);
        }
        document.title = translateString(document.title);
    }

    function restoreTurkish() {
        for (const node of translatedNodes) {
            // Yalnizca dugum hala BIZIM yazdigimiz ceviriyi gosteriyorsa geri
            // yaz — uygulama arada metni guncellediyse (__whisperI18nValue ile
            // artik eslesmiyorsa) sahiplik uygulamaya gecmistir, ezilmez.
            if (node.isConnected && node.__whisperI18nOriginal != null
                && node.__whisperI18nValue === node.data) {
                node.data = node.__whisperI18nOriginal;
            }
            delete node.__whisperI18nOriginal;
            delete node.__whisperI18nValue;
        }
        translatedNodes.clear();
        for (const [element, values] of translatedAttributes) {
            if (!element.isConnected) continue;
            for (const [name, record] of Object.entries(values)) {
                if (element.getAttribute(name) === record.translated) element.setAttribute(name, record.original);
            }
            // Saklamanin sahipligi burada biter: TR donusunden sonra uygulamanin
            // yazdigi deger (eski ceviriye benzes bile) yeniden sahiplenilmesin.
            delete element.__whisperI18nAttrRec;
        }
        translatedAttributes.clear();
        if (document.title === EN['Whisper Transkripsiyon + Çeviri Pro']) {
            document.title = 'Whisper Transkripsiyon + Çeviri Pro';
        }
    }

    function syncSelector() {
        const select = document.getElementById('uiLanguage');
        if (select) select.value = currentLanguage;
    }

    function setLanguage(language, persist = true) {
        const next = normalizeLanguage(language);
        if (next === currentLanguage && document.documentElement.dataset.uiReady === 'true') return;
        if (currentLanguage === 'en') restoreTurkish();
        currentLanguage = next;
        document.documentElement.lang = next;
        document.documentElement.dataset.uiLang = next;
        if (persist) storage().setItem(STORAGE_KEY, next);
        syncSelector();
        if (next === 'en') localizeTree(document.body || document.documentElement);
        document.documentElement.dataset.uiReady = 'true';
        document.dispatchEvent(new CustomEvent('whisper:language-changed', {detail: {language: next}}));
        notifyMainProcess();
    }

    // Backend'den gelen Turkce hata/mesaj metnini arayuz diline cevirir (sozluk + desen).
    window.translateServerMessage = value => translateString(String(value == null ? '' : value));
    window.uiText = value => translateString(String(value == null ? '' : value));
    window.whisperI18n = Object.freeze({
        t: value => translateString(String(value == null ? '' : value)),
        getLanguage: () => currentLanguage,
        setLanguage,
        refresh: () => currentLanguage === 'en' && localizeTree(document.body || document.documentElement),
        // Uzun oturum sizinti teshisi: budanan dugumler set/map'te kalmamali.
        debugStats: () => ({ translatedNodes: translatedNodes.size, translatedAttributes: translatedAttributes.size }),
        // Electron ana sureci icin anahtar/ceviri tablosu ('{0}' = degisken).
        mainProcessTable
    });

    try { currentLanguage = normalizeLanguage(storage().getItem(STORAGE_KEY)); }
    catch (_) { currentLanguage = DEFAULT_LANGUAGE; }

    function untrackRemoved(node) {
        // DOM'dan dusen dugumleri izlemeyi birak: budanan transkript satirlari
        // ve gecici kutular set/map'te birikerek uzun oturumda sizinti yaratirdi.
        // Ayrilan kokun tum alt agaci da ayrilmistir; kontrol cagri yerinde kokte
        // bir kez yapilir, burada kosulsuz supurulur.
        if (node.nodeType === Node.TEXT_NODE) translatedNodes.delete(node);
        else if (node.nodeType === Node.ELEMENT_NODE) translatedAttributes.delete(node);
        for (const child of node.childNodes || []) untrackRemoved(child);
    }

    const observer = new MutationObserver(mutations => {
        for (const mutation of mutations) {
            // Tasinma (appendChild) mutation'i da removal uretir; callback
            // aninda tasinan kok zaten baglidir — izleme kaydi korunur.
            for (const node of mutation.removedNodes || []) {
                if (!node.isConnected) untrackRemoved(node);
            }
        }
        if (currentLanguage !== 'en') return;
        for (const mutation of mutations) {
            if (mutation.type === 'characterData') translateTextNode(mutation.target);
            else if (mutation.type === 'attributes') translateAttribute(mutation.target, mutation.attributeName);
            else for (const node of mutation.addedNodes) localizeTree(node);
        }
    });
    observer.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ATTRIBUTE_NAMES
    });

    window.addEventListener('storage', event => {
        if (event.key === STORAGE_KEY && event.newValue) setLanguage(event.newValue, false);
    });
    document.addEventListener('DOMContentLoaded', () => setLanguage(currentLanguage, false), {once: true});
})();
