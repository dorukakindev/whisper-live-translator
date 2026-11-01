# Botsuz Discord konuşma modu

Kaynak: kullanıcı Discord konuşmalarına yetişmeyen transkripsiyon için araştırılan çözümleri uygulama yetkisini verdi; bot ve benzeri Discord bağlantılarını açıkça reddetti. Sistem sesi/WASAPI kullanılacak.

Başlangıç main: d9f586de730aad1946d2faa6a382ea05708c2c04. Dal: codex/discord-live-mode.

## Bağlayıcı sınırlar

- Bot, kullanıcı hesabı otomasyonu, Discord enjeksiyonu veya bulut ses yükleme yok.
- Normal/oyun/mikrofon/PTT davranışı korunur. Discord ayarı yalnız sistem sesi için etkindir; kullanıcı normal ayarlarını ezmez. Model habersiz değiştirilmez.
- Metin önceliklidir; kimlik asenkron tamamlanır. Sessiz kelime atlama veya sahte sıfır gecikme iddiası yok. Baskı/drop açık metrik olmalıdır.
- Clear/session/profile/stop/manuel kişi düzeltme/revision korumaları korunur. Ham ses yalnız sınırlı RAM bağlamında; disk/rapor/commit'e özel ses yazılmaz.
- Türkçe yorumlar/backend LF/Windows birincil; test, bağımsız standart/şartname incelemesi, Windows CI ve yetkili güvenli main entegrasyonu.

## Uygulama

1. Backend: discord_mode boolean ayar/API/snapshot. Discord önceliği oyun profiline üstündür; normal ayarları değiştirmez. Başlangıç profili 0,45 sn sessizlik, en fazla4 sn konuşma; kısa parçaların konuşmacı bağlamı ve kelime sınırları ölçülür. Mevcut quiet-split tail yolu ses kaybetmeden kullanılır; test olmadan örtüşme/dedup eklenmez.
2. Baskı ölçümü: kuyruktaki toplam ses saniyesi, ASR gerçek zaman oranı (RTF), bekleme/çıkarım süreleri ve atlanan ses sayacı. Metin tüketicisi önceliği korunur; yükte kısmi önizleme seyrekleşir/atlanır. Otomatik model değişimi yerine açık öneri sunulur.
3. Konuşmacı: kısa ASR parçalarından bağımsız sınırlı geçmiş ses bağlamı (en fazla8 sn) değerlendirilebilir; mevcut parçanın sıraları doğru zamana kırpılır, önceki kişinin kimliği yeni parçaya çoğunlukla taşınmaz. Kuyruk kaybında/clear/oturum sınırında bağlam sıfırlanır. Güvenle uygulanamazsa kısa parçanın mevcut güvenli yolu korunur ve sınır belgelenir.
4. Ön yüz: bot gerektirmeyen açık Discord modu düğmesi/ayar durumu; server snapshot otoritesi, istek10sn timeout ve çok pencere senkronu. Kuyruk saniyesi/RTF ve aşırı yük önerisi görünür, TR/EN tam.
5. Kanıt: açık lisanslı LibriSpeech ile gerçek yerel Faster-Whisper kısa/uzun klip karşılaştırması; kaynak bekleme üst sınırı ve işlem RTF ayrı. Sentetik lifecycle/yoğunluk/kelime/kimlik regresyonları + gerçek Windows Electron kontrolleri. Gerçek Discord/uçtan uca ve gated model sınırı açıkça yazılır.

## Kararlar

- Önce mevcut motorun bölme ve kaynak planlaması iyileştirilir. WhisperLiveKit/SimulStreaming araştırma kaynağıdır; yeni runtime motoru karşılaştırmasız kurulup varsayılan yapılmaz.
- Azami4 sn, araştırmada önerilen3–5sn aralığındaki başlangıç seçimidir; gerçek konuşmada kalite/gecikme ayrıca ölçülür.
- Bağımsız görevlerde üretim dosyalarını tek implementer sırayla sahiplenir; root ölçüm/belge/CI koordinasyonunu yapar.
