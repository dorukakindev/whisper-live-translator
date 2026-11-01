# Canlı akış ve genel iyileştirme planı

Kaynak: kullanıcı Discord gecikmesi/kişi karışması ve genel hata/iyileştirme incelemesini, uygun upstream yaklaşımlarını uygulamayı ve yerel testlerle main entegrasyonunu istedi. Başlangıç main445226d8adff1abc3ba8532119e4e86ce1a5bf73; dal codex/live-flow-hardening.

## Bağlayıcı sınırlar

- Sistem sesi; bot, hesap otomasyonu, Discord enjeksiyonu ve bulut ses yükleme yok. Gerçek özel ses/profil/anahtar test veya commit'e girmez.
- Actions manuel kalır; yayın kapısı yerel Windows testleri, kaynak taraması ve bağımsız incelemedir. Kullanıcı main entegrasyonunu açıkça yetkilendirdi.
- Türkçe yorumlar/backend LF, normal/game/mic/PTT, metin/kelime sırası ve session/clear/profile/revision korumaları korunur. Gecikme iyileştirmesi için yapılan kayıp açık sayaçla bildirilir; gizli ses atlama veya sıfır gecikme iddiası yok.
- Eşikler ölçümsüz gevşetilmez; büyük motor/bağımlılık değişimi yapılmaz. Küçük ve doğrulanabilir upstream fikirleri bağımsız uygulanır, kaynak/karar belgelenir.

## Doğrulanan sorunlar

1. Transcript commit'i sonrası disk yazımında reset/clear/stop olursa eski ses yeni profil nesliyle identify_speaker'a girebilir; callback koruması centroid/ad yan etkisini geri almaz. Sahiplik, iş gönderilmeden ve profil mutasyonundan önce aynı nesil/oturumla doğrulanmalı.
2. start/end_seconds ASR bitişinden hesaplanıyor; kuyruk ve işlem gecikmesi export zamanlarını ileri kaydırıyor. Capture örnek konumu/ses zaman metadata'sı kuyrukla taşınmalı; drop/drain temizliği tutarlı kalmalı.
3. resyncAfterReconnect durum snapshot'ını aldıktan sonra geçmiş isteğini bekliyor; bu sırada yeni lifecycle olayı gelince eski durum yine uygulanıyor. Capture durum sürümü/sahipliğiyle gecikmiş snapshot reddedilmeli.
4. Metin düzeltme backend'in koruduğu tek konuşmacı atamasını DOM/sayaçtan siliyor; yeni revision/metinden sonra geçerli atama yeniden uygulanmalı, eski karma hizalama geri getirilmemeli.
5. Başka pencereden capture_started olayı yalnız sayaç/durum metnini değiştiriyor; isCapturing ve Durdur düğmesi kapalı kalıyor, sonraki stop temizliği atlanıyor. Ayrıca sonlandırılan oturumun geç started olayı aynı kimlikle yeniden benimsenebiliyor. Sunucu başlangıcı tüm yerel kontrollerle benimsenmeli, aynı bitmiş oturum reddedilmeli.

## Uygulama sırası

- Backend sahibi: önce dört sahiplik/zaman sorunu için RED→GREEN testleri. Profil mutasyonunda kilit sırası korunur; yalnız submission öncesi kontrol yeterli değildir.
- Discord yük politikası: FIFO'yu yalnız parça sayısıyla değil ses saniyesiyle de sınırla (başlangıç8sn; uzun tek parça/PTT korunur). Baskı varken kuyrukta zaten bekleyen küçük ve kesintisiz parçaları en fazla4sn grupta birleştirmek değerlendirilsin; boş kuyrukta yapay bekleme yok. Normal/mic/PTT davranışı korunur; discontinuity/metaveri sınırları aşılmaz. İşlenmiş ses sırası/kayıp/tekrar ve ASR çağrı sayısı replay ile ölçülür.
- Frontend sahibi: yeniden bağlantı/lifecycle sahipliği ve tek konuşmacı düzeltme; yeni yük sayaçlarını anlamlı göster; TR/EN ve iki pencere/clear/prune/late HTTP testleri.
- Yerel ilgili ve gerektiğinde geniş backend/smoke, plainNode, gerçek Windows Electron, ayrıport HTTP, build/packagedHTTP, kaynak taraması. Bağımsız standart/şartname incelemesi sonra PR ve normal main merge.

## Upstream araştırma

- WhisperLiveKit audio_processor.py ve troubleshooting.md: sesi sample bütçesiyle sınırlama ve küçük parçaları birleştirerek gereksiz encoder tekrarını azaltma. Buradaki politika kendi kodumuzda, mevcut senkron kuyruk sözleşmesiyle uygulanır; runtime paketi eklenmez.
- Diart clustering.py: aktif/temiz sesle sınırlı merkez güncellemesi ve kimlik kısıtları. Mevcut temkinli tracker korunur; eşikler rastgele değiştirilmez.
- Whisper-Streaming whisper_online.py: metin/zaman akışını işleme hızından ayırma yaklaşımı; kaynak örnek zamanı bizim kuyruk metadata'sında tutulur.

## İlerleme

- İki bağımsız salt-okunur ön inceleme, yukarıdaki sahiplik/zaman ve arayüz hatalarını doğruladı. Uygulama dosyaları görevler arasında sırayla devredildi.
- Sahiplik, kaynak zamanları, 8sn Discord ses bütçesi ve en fazla4sn mevcut-parça birleştirme uygulandı. Tüm giriş örneklerinin sırası ve eksiksizliği gerçek consumer replay ile doğrulandı; karşılaştırmalı CUDA ASR ölçümü kaynaklarıyla `docs/LIVE-FLOW-REVIEW.md` içinde.
- Son incelemelerde geçmiş toparlamanın lifecycle yarışıyla tamamen atlanması, disconnect sonrasında eski HTTP'nin durum yazması ve değişen backend epoch'unun toparlanmaması da düzeltildi. Aynı epoch için tek status; değişmiş epoch/lifecycle yarışında tek ek doğrulama GET'i var. İki bağımsız tekrar incelemesinde açık P1/P2 kalmadı.
- 301backend/1306alt test, tam smoke, 28Node, gerçek Windows Electron capture-lifecycle/Cockpit, kaynak+portable HTTP, build/tarama ve dosya eşitliği geçti. Gerçek Discord/WASAPI ve tam gated diarization denenmedi.
- PR #76, `a32f6cd70e8d1aab3dea2b7b9fcf2343868eaa65` HEAD koşuluyla normal merge edildi. Main `69d59bcaefcbac2cf05caa4ad8ad76d2d2b1eb3c`; yerel main fast-forward eşitlendi. Actions manuel kaldı. Yayın ayrıntıları tarihli devir notunda tutulur.
