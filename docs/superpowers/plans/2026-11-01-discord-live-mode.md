# Botsuz Discord konuşma modu

Kaynak: kullanıcı Discord konuşmalarına yetişmeyen transkripsiyon için araştırılan çözümleri uygulama yetkisini verdi; bot ve benzeri Discord bağlantılarını açıkça reddetti. Sistem sesi/WASAPI kullanılacak.

Başlangıç main: d9f586de730aad1946d2faa6a382ea05708c2c04. Dal: codex/discord-live-mode.

## Bağlayıcı sınırlar

- Bot, kullanıcı hesabı otomasyonu, Discord enjeksiyonu veya bulut ses yükleme yok.
- Normal/oyun/mikrofon/PTT davranışı korunur. Discord ayarı yalnız sistem sesi için etkindir; kullanıcı normal ayarlarını ezmez. Model habersiz değiştirilmez.
- Metin önceliklidir; kimlik asenkron tamamlanır. Sessiz kelime atlama veya sahte sıfır gecikme iddiası yok. Baskı/drop açık metrik olmalıdır.
- Clear/session/profile/stop/manuel kişi düzeltme/revision korumaları korunur. Ham ses yalnız sınırlı RAM bağlamında; disk/rapor/commit'e özel ses yazılmaz.
- Türkçe yorumlar/backend LF/Windows birincil; yerel test, bağımsız standart/şartname incelemesi ve yetkili güvenli main entegrasyonu. Kullanıcının sonraki açık kararıyla Windows CI bekleme şartı kaldırıldı; Actions otomatik tetiklemeleri kapatılır.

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

## İlerleme ve kanıt

- İlk kod 7f897991e51ba09fd2a5b52a1bbe45a438b6e236; ayrı davranış/ölçüm belgesi c0f812d.
- Gerçek üretim yakalama yönteminin sentetik ses replay'i: ilk enqueue Discord4,02sn/normal15,0sn; parçalar birleştirildiğinde bütün örnekler aynı sırada, kayıp/tekrar yok. Gerçek tüketici metodu kuyruk bekleme/RTF ve clear/session stale guard'larıyla sınandı. İlgili48test+13alt senaryo geçti.
- Gerçek yerel CUDA deneyi ve bağımsız yeniden çalıştırılabilir ASR CLI doğrulandı; metin/doğruluk veya Discord uçtan uca başarısı iddia edilmez.
- 27 plain Node dosyası (alt süreç isteyen biri izinli tekrar), Windows Electron ve ayrı port gerçek HTTP geçti. i18n651aday/0LEAK; inline3blok,6BAT,pyflakes,scan temiz.
- Standartlar incelemesi2P2; şartname incelemesi aynı2+aktif capture modunun yerel seçiciden gösterilmesi P2'sini buldu. Tek düzeltme dalgası: epoch/revision snapshot sıralaması, bounded recovery ve aktif backend durumunu gösterme. Son sonuç tarihli devir notundadır.
- Konuşmacı için eski güvenli klip yolu korundu. Geçmiş8sn bağlamı, mevcut identify_speaker profil mutasyonu pencere kırpmasından önce olduğundan bu çalışmada eklenmedi; önceki kişiyi yeni metne taşıma riski alınmadı. Kısa/belirsiz sesler bilinmeyen kalabilir.
